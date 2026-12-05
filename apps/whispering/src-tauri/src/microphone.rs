//! The microphone: one state, in memory, that only this module changes. A
//! press (a global shortcut, the window, the pill or the `whispering`
//! command) opens the microphone and records `recordings/<id>.webm`; the
//! next closes it and hands the recording to the worker (`Worker::finish`),
//! which does everything after.
//!
//! One task owns the state and takes one `Input` at a time from one
//! channel, which the shortcuts, the commands, the recorder's signals and
//! its own slow steps all send to. Opening (the system's permission prompt,
//! the device) and closing (finishing the file, writing the first note) run
//! elsewhere and post back, so the task never waits, and a press while the
//! microphone opens or closes is seen at once and leaves it alone.
//!
//! The settings are read once, as a recording starts: which microphone,
//! whether media pauses and sounds play, and everything the worker does
//! with it after. The shortcuts are told them too, and told at every change
//! whether a cancel would throw something away, which is when they hold
//! Escape (`shortcuts.rs`).
//!
//! Every change is the event `microphone`, to every window; a window that
//! missed some reads the state with `microphone_read`. What a press came to
//! is answered to whoever pressed (`Engine::press`: a window, or the
//! `whispering` command through `outside.rs`), and is the folder's to say
//! to the windows (the event `outcome`, `worker.rs`): the recording handed
//! over, or why there is none.

use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Runtime, State};
use tauri_plugin_epicenter_recorder::{RecorderError, RecordingSignal, Signals, StoppedRecording};
use tokio::sync::{mpsc, oneshot, watch};

use crate::settings::Settings;
use crate::shortcuts::{ShortcutName, Shortcuts};
use crate::worker::{now_ms, Ended, NotRecorded, NotRecordedName, Worker};
use crate::{files, media, recordings, sounds};

/// The event every change of the microphone sends to every window, with
/// `Microphone`.
pub const MICROPHONE: &str = "microphone";

/// A hold-to-talk press let go sooner than this after the microphone opened
/// was a slip of the hand, and is thrown away.
const TAP: Duration = Duration::from_millis(300);

/// How long a recording may send only silence before the screens say so.
/// A test does not wait three seconds for it.
const QUIET: Duration = Duration::from_millis(if cfg!(test) { 60 } else { 3000 });

/// A level above this is sound. A microphone that sends nothing louder (a
/// muted one, or one that sends digital silence, about -91 dB) is worth
/// pointing out. The page's own meter uses it too.
pub const HEARD: f64 = 0.0005;

/// How long quitting waits for paused media to play again.
const QUIT: Duration = Duration::from_millis(500);

/// The microphone.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Microphone {
    /// Closed.
    Idle,
    /// Asking for access and opening the device. Only a cancel changes
    /// anything here: it abandons the recording.
    Opening,
    /// Recording.
    Listening {
        /// When the microphone opened, in milliseconds since 1970. It is
        /// typed as a whole number for the page, as is `level`: specta
        /// writes a float as `number | null`, for a NaN these never are.
        #[specta(type = u32)]
        started_at: f64,
        trigger: Trigger,
        /// The latest level, from 0 to 1, about twenty times a second.
        #[specta(type = u32)]
        level: f32,
        /// Whether only silence has arrived for the last few seconds.
        silent: bool,
    },
    /// Finishing the file and writing its note. A press here changes nothing.
    Closing,
}

/// What started a recording.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Trigger {
    /// The start-and-stop shortcut, the Record button, the pill, or a call.
    Toggle,
    /// The hold-to-talk shortcut: it records while the keys are down.
    Hold,
}

/// The sound that marks a recording starting or stopping.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sound {
    Start,
    Stop,
}

/// What a window or the `whispering` command asks of the microphone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Press {
    /// Start recording; one under way goes on. Refused while the last one
    /// is still closing.
    Start,
    /// Stop and keep the recording under way, or give up on one that is
    /// still opening. It never starts one, so a Stop that lands just after
    /// a recording ended does nothing.
    Stop,
    /// Start recording, or stop and keep it.
    Toggle,
    /// Stop and throw away what was recorded, or give up on opening.
    Cancel,
}

/// What a press is answered, once the microphone is listening or idle:
/// whether it records now, and the id of the recording this press started,
/// or stopped and handed to the worker. A press that kept nothing, or found
/// nothing to stop, has no id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Pressed {
    pub recording: bool,
    pub id: Option<String>,
}

/// The answer to a press that found the microphone idle and left it so.
const NOTHING: Pressed = Pressed {
    recording: false,
    id: None,
};

/// What a press is answered: an error is one that left no recording with a note.
type Answer = Result<Pressed, NotRecorded>;

/// Everything the microphone does outside its own state and the folder, so
/// a test can stand in for the recorder, the media controls, the sounds,
/// the windows and the settings file.
pub trait Hands: Send + Sync + 'static {
    /// The settings as the file holds them now.
    fn settings(&self) -> Result<Settings, String>;
    /// Pause what is playing, and answer what to hand `resume_media`.
    fn pause_media(&self) -> impl Future<Output = Vec<String>> + Send;
    /// Play again what `pause_media` paused. The future borrows nothing,
    /// so it can outlive the call.
    fn resume_media(&self, paused: Vec<String>) -> impl Future<Output = ()> + Send + use<Self>;
    /// Ask for microphone access, open `device` or the system default, and
    /// record `recordings/<id>.webm`. Its level and an ending nobody asked
    /// for arrive on `signals`. It blocks until it records or is refused.
    fn open(&self, id: &str, device: Option<&str>, signals: Signals) -> Result<(), RecorderError>;
    /// Stop recording and finish the file in place. It blocks.
    fn close(&self) -> Result<StoppedRecording, RecorderError>;
    /// Play `sound`.
    fn sound(&self, sound: Sound);
    /// Tell the windows the microphone is now `microphone`.
    fn say(&self, microphone: &Microphone);
}

/// What the microphone's task takes from its channel.
enum Input {
    /// A press; `answer` hears what it came to once the microphone settles.
    Press(Press, Option<oneshot::Sender<Answer>>),
    /// The hold-to-talk keys went down, or came up.
    Hold(bool),
    /// Media was paused for the recording that is opening.
    Paused(Vec<String>),
    /// The opening finished.
    Opened(Result<(), RecorderError>),
    /// The recorder said something about the recording `id`. The id is
    /// kept: the recorder may say a recording ended a moment after that
    /// recording was stopped, when the next may already be under way.
    Signal(String, RecordingSignal),
    /// The recorder stopped and finished the file, or could not.
    Stopped(Result<StoppedRecording, RecorderError>),
    /// The closing finished: why no note was written, if none was.
    Closed(Option<NotRecorded>),
    /// The app is quitting: play again what was paused, and say when done.
    Quit(oneshot::Sender<()>),
}

/// The recording under way, from the press that started it.
struct Take {
    id: String,
    trigger: Trigger,
    /// The settings read as it started, or why they could not be read.
    /// The worker is handed these, and transcribes nothing on an error.
    settings: Result<Settings, String>,
    /// Whether the settings ask for the start and stop sounds.
    sounds: bool,
    /// What media pause paused, to play again after.
    paused: Vec<String>,
    /// When the microphone opened.
    opened_at: Instant,
    /// When the microphone last sent sound.
    heard_at: Instant,
    /// Why the recorder ended it, if it did. Read when its note is written,
    /// so an ending that lands while it closes still reaches the note.
    ended: Option<Ended>,
    /// Given up on while it opened: it is thrown away once it has.
    abandoned: bool,
    /// Whether it is kept as it closes.
    keep: bool,
}

struct Machine<H: Hands> {
    hands: Arc<H>,
    worker: Worker,
    shortcuts: Shortcuts,
    inputs: mpsc::UnboundedSender<Input>,
    state: watch::Sender<Microphone>,
    /// The recording from its press until its closing finishes.
    take: Option<Take>,
    /// The presses to answer once the microphone settles.
    waiting: Vec<oneshot::Sender<Answer>>,
}

impl<H: Hands> Machine<H> {
    fn set(&self, microphone: Microphone) {
        self.hands.say(&microphone);
        // Escape cancels a recording that opens or listens, and is let go
        // on every way out of those two, since each one comes through here.
        self.shortcuts.cancellable(matches!(
            microphone,
            Microphone::Opening | Microphone::Listening { .. }
        ));
        self.state.send_replace(microphone);
    }

    /// The microphone is listening or idle: say so, and answer every press
    /// that waited for it what it came to. A failure is said to the
    /// windows too, once, since no note will say it.
    fn settle(&mut self, microphone: Microphone, came: Answer) {
        if let Err(failure) = &came {
            self.worker.folder.unrecorded(failure.clone());
        }
        self.set(microphone);
        for answer in self.waiting.drain(..) {
            let _ = answer.send(came.clone());
        }
    }

    /// Run a blocking step off this task, and post what it answers.
    fn off_task<T: Send + 'static>(
        &self,
        step: impl FnOnce() -> T + Send + 'static,
        answer: impl FnOnce(Result<T, String>) -> Input + Send + 'static,
    ) {
        let inputs = self.inputs.clone();
        tauri::async_runtime::spawn(async move {
            let done = tauri::async_runtime::spawn_blocking(step).await;
            let _ = inputs.send(answer(done.map_err(|error| error.to_string())));
        });
    }

    fn resume(&self, paused: Vec<String>) {
        if !paused.is_empty() {
            tauri::async_runtime::spawn(self.hands.resume_media(paused));
        }
    }

    fn handle(&mut self, input: Input) {
        let state = self.state.borrow().clone();
        match (input, state) {
            (Input::Press(press, answer), state) => {
                // Answered now: nothing to stop or cancel, or recording
                // already, and nothing to wait for.
                let now = match (press, state) {
                    (Press::Start | Press::Toggle, Microphone::Idle) => {
                        self.open(Trigger::Toggle);
                        None
                    }
                    (Press::Stop | Press::Toggle, Microphone::Listening { .. }) => {
                        self.close(true);
                        None
                    }
                    (Press::Cancel, Microphone::Listening { .. }) => {
                        self.close(false);
                        None
                    }
                    // Nothing has been said into it yet: a stop gives up
                    // on it as a cancel does, so a start and then a stop
                    // never leave the microphone open.
                    (Press::Stop | Press::Cancel, Microphone::Opening) => {
                        self.abandon();
                        None
                    }
                    // Answered what the closing comes to, a start would
                    // read as done when nothing records: refused, to the
                    // caller alone, since the recording closing is fine.
                    (Press::Start, Microphone::Closing) => {
                        if let Some(answer) = answer {
                            let _ = answer.send(Err(NotRecorded {
                                name: NotRecordedName::NotStarted,
                                message: "The last recording is still being saved. Try again in a moment.".to_string(),
                                ended: None,
                            }));
                        }
                        return;
                    }
                    (Press::Stop | Press::Cancel, Microphone::Idle) => Some(NOTHING),
                    (Press::Start, Microphone::Listening { .. }) => Some(Pressed {
                        recording: true,
                        id: self.take.as_ref().map(|take| take.id.clone()),
                    }),
                    // A toggle or a start while it opens, and a toggle,
                    // stop or cancel while it closes: left alone, and
                    // answered what that comes to.
                    _ => None,
                };
                match (answer, now) {
                    (Some(answer), Some(now)) => drop(answer.send(Ok(now))),
                    (Some(answer), None) => self.waiting.push(answer),
                    (None, _) => {}
                }
            }
            (Input::Hold(true), Microphone::Idle) => self.open(Trigger::Hold),
            (Input::Hold(false), state) => {
                let Some(take) = self
                    .take
                    .as_ref()
                    .filter(|take| take.trigger == Trigger::Hold)
                else {
                    return;
                };
                match state {
                    // Let go while it opens: nothing will be said into it.
                    Microphone::Opening => {
                        self.abandon();
                    }
                    Microphone::Listening { .. } => {
                        let slip = take.opened_at.elapsed() < TAP;
                        self.close(!slip);
                    }
                    _ => {}
                }
            }
            (Input::Paused(paused), _) => match self.take.as_mut() {
                Some(take) if !take.abandoned => take.paused = paused,
                _ => self.resume(paused),
            },
            (Input::Opened(opened), Microphone::Opening) => self.opened(opened),
            (Input::Signal(id, signal), state) => self.signal(&id, signal, state),
            (Input::Stopped(stopped), Microphone::Closing) => self.stopped(stopped),
            (Input::Closed(failure), Microphone::Closing) => {
                let Some(take) = self.take.take() else {
                    return;
                };
                self.resume(take.paused);
                if take.keep && take.sounds {
                    self.hands.sound(Sound::Stop);
                }
                let came = match failure {
                    Some(failure) => Err(failure),
                    None => Ok(Pressed {
                        recording: false,
                        id: take.keep.then_some(take.id),
                    }),
                };
                self.settle(Microphone::Idle, came);
            }
            (Input::Quit(done), _) => {
                // The recorder finishes the file itself as the app exits.
                let paused = self
                    .take
                    .as_mut()
                    .map(|take| std::mem::take(&mut take.paused))
                    .unwrap_or_default();
                let resuming = self.hands.resume_media(paused);
                tauri::async_runtime::spawn(async move {
                    resuming.await;
                    let _ = done.send(());
                });
            }
            // Key repeat, or a step's answer for a state already left.
            (Input::Hold(true) | Input::Opened(_) | Input::Stopped(_) | Input::Closed(_), _) => {}
        }
    }

    /// Start a recording: read the settings, then pause media when they
    /// ask and open the microphone, both off this task.
    fn open(&mut self, trigger: Trigger) {
        let id = recordings::time_id(now_ms());
        let settings = self.hands.settings();
        // A shortcut changed in the file by hand is held from here on.
        if let Ok(read) = &settings {
            self.shortcuts.settings(read);
        }
        // The file that cannot be read records from the default microphone.
        let using = settings.clone().unwrap_or_default();
        let now = Instant::now();
        self.take = Some(Take {
            id: id.clone(),
            trigger,
            settings,
            sounds: using.output_sounds,
            paused: Vec::new(),
            opened_at: now,
            heard_at: now,
            ended: None,
            abandoned: false,
            keep: false,
        });
        // From here until it stops, its growing audio is not a recording
        // the list shows or anyone can transcribe.
        self.worker.folder.record(&id);
        self.set(Microphone::Opening);
        let (hands, inputs) = (self.hands.clone(), self.inputs.clone());
        tauri::async_runtime::spawn(async move {
            // Before the microphone opens and before any sound of ours, and
            // told at once: opening may wait on a person, or never answer.
            if using.output_pause_media {
                let _ = inputs.send(Input::Paused(hands.pause_media().await));
            }
            let signals: Signals = {
                let (inputs, id) = (inputs.clone(), id.clone());
                Arc::new(move |signal| {
                    let _ = inputs.send(Input::Signal(id.clone(), signal));
                })
            };
            let opened = tauri::async_runtime::spawn_blocking(move || {
                hands.open(&id, using.microphone.as_deref(), signals)
            })
            .await
            .unwrap_or_else(|error| {
                Err(RecorderError::Failed {
                    message: error.to_string(),
                })
            });
            let _ = inputs.send(Input::Opened(opened));
        });
    }

    /// Give up on the recording that is opening. Media plays again now,
    /// since the opening may never answer; the recording is thrown away
    /// when it does.
    fn abandon(&mut self) {
        let Some(take) = self.take.as_mut().filter(|take| !take.abandoned) else {
            return;
        };
        take.abandoned = true;
        // Nothing is left to cancel, and the opening may never answer.
        self.shortcuts.cancellable(false);
        let paused = std::mem::take(&mut take.paused);
        self.resume(paused);
    }

    fn opened(&mut self, opened: Result<(), RecorderError>) {
        let Some(take) = self.take.as_mut() else {
            return;
        };
        if let Err(error) = opened {
            let take = self.take.take().expect("just read");
            self.resume(take.paused);
            // Whatever the recorder left of a recording it could not start.
            let folder = self.worker.folder.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if let Err(message) = folder.discard(&take.id) {
                    log::warn!("{message}");
                }
            });
            let name = match error {
                RecorderError::NoInputDevice { .. } | RecorderError::InputUnavailable { .. } => {
                    NotRecordedName::NoMicrophone
                }
                _ => NotRecordedName::NotStarted,
            };
            let failure = NotRecorded {
                name,
                message: error.to_string(),
                ended: None,
            };
            return self.settle(Microphone::Idle, Err(failure));
        }
        // Given up on while it opened: nothing was said into it.
        if take.abandoned {
            return self.close(false);
        }
        // Timed from here, when the microphone is open: the clock, the
        // silence, and a hold's length count what could be recorded.
        take.opened_at = Instant::now();
        take.heard_at = take.opened_at;
        let (trigger, sounds, ended) = (take.trigger, take.sounds, take.ended.is_some());
        let id = Some(take.id.clone());
        self.settle(
            Microphone::Listening {
                started_at: now_ms() as f64,
                trigger,
                level: 0.0,
                silent: false,
            },
            Ok(Pressed {
                recording: true,
                id,
            }),
        );
        if sounds {
            self.hands.sound(Sound::Start);
        }
        // The recorder ended it before this was taken: keep what there is.
        if ended {
            self.close(true);
        }
    }

    fn signal(&mut self, id: &str, signal: RecordingSignal, state: Microphone) {
        // A recording that is over has nothing to say about this one.
        let Some(take) = self.take.as_mut().filter(|take| take.id == id) else {
            return;
        };
        match (signal, state) {
            (
                RecordingSignal::Level { level },
                Microphone::Listening {
                    started_at,
                    trigger,
                    ..
                },
            ) => {
                let now = Instant::now();
                if f64::from(level) > HEARD {
                    take.heard_at = now;
                }
                let silent = now.duration_since(take.heard_at) > QUIET;
                self.set(Microphone::Listening {
                    started_at,
                    trigger,
                    level,
                    silent,
                });
            }
            // Whenever it lands, while it opens, listens or closes, the
            // note is written after and says it.
            (RecordingSignal::Ended { reason }, state) => {
                take.ended.get_or_insert(reason.into());
                // What was captured is kept, as if the person had stopped.
                if matches!(state, Microphone::Listening { .. }) {
                    self.close(true);
                }
            }
            _ => {}
        }
    }

    /// Stop the recording under way, off this task.
    fn close(&mut self, keep: bool) {
        let Some(take) = self.take.as_mut() else {
            return;
        };
        take.keep = keep;
        self.set(Microphone::Closing);
        let hands = self.hands.clone();
        self.off_task(
            move || hands.close(),
            |stopped| {
                Input::Stopped(
                    stopped.unwrap_or_else(|message| Err(RecorderError::Failed { message })),
                )
            },
        );
    }

    /// The recorder has stopped. Kept, the recording is handed to the
    /// worker, whose first write is its note; thrown away, its audio is
    /// deleted. Either is disk work, off this task.
    fn stopped(&mut self, stopped: Result<StoppedRecording, RecorderError>) {
        let Some(take) = self.take.as_ref() else {
            return;
        };
        let (id, worker) = (take.id.clone(), self.worker.clone());
        if let Err(error) = &stopped {
            log::warn!("Recording {id} could not be finished: {error}");
        }
        if !take.keep {
            return self.off_task(
                move || {
                    // The person asked for nothing to be kept, and nothing
                    // more can be done: the audio shows in the list.
                    if let Err(message) = worker.folder.discard(&id) {
                        log::warn!("A cancelled recording was not deleted: {message}");
                    }
                },
                |_| Input::Closed(None),
            );
        }
        // A file that could not be finished still holds what reached the
        // disk, so it is handed over all the same, its length unknown.
        let duration_ms = stopped.map_or(0, |stopped| stopped.duration_ms);
        let (ended, settings) = (take.ended, take.settings.clone());
        self.off_task(
            move || worker.finish(&id, duration_ms, ended, settings),
            move |finished| {
                let written = finished.and_then(|written| written);
                Input::Closed(written.err().map(|message| NotRecorded {
                    name: NotRecordedName::NotSaved,
                    message,
                    ended,
                }))
            },
        );
    }
}

/// The microphone as the app holds it: where presses go, and its state.
#[derive(Clone)]
pub struct Engine {
    inputs: mpsc::UnboundedSender<Input>,
    state: watch::Receiver<Microphone>,
}

impl Engine {
    /// Start the microphone's task, idle. It hands what it records to
    /// `worker`, and tells `shortcuts` when Escape cancels.
    pub fn start<H: Hands>(hands: Arc<H>, worker: Worker, shortcuts: Shortcuts) -> Self {
        let (inputs, mut queue) = mpsc::unbounded_channel();
        let (state, read) = watch::channel(Microphone::Idle);
        let mut machine = Machine {
            hands,
            worker,
            shortcuts,
            inputs: inputs.clone(),
            state,
            take: None,
            waiting: Vec::new(),
        };
        tauri::async_runtime::spawn(async move {
            while let Some(input) = queue.recv().await {
                machine.handle(input);
            }
        });
        Self {
            inputs,
            state: read,
        }
    }

    /// The microphone now.
    pub fn read(&self) -> Microphone {
        self.state.borrow().clone()
    }

    /// A global shortcut's keys went down or came up (`shortcuts.rs`). It
    /// only sends: the shortcut's callback runs on the main thread.
    pub fn key(&self, name: ShortcutName, down: bool) {
        let input = match name {
            ShortcutName::Hold => Input::Hold(down),
            ShortcutName::Toggle if down => Input::Press(Press::Toggle, None),
            ShortcutName::Cancel if down => Input::Press(Press::Cancel, None),
            _ => return,
        };
        let _ = self.inputs.send(input);
    }

    /// Press, and answer what it came to once the microphone is listening
    /// or idle: open and recording, or the recording handed to the worker
    /// with its note written. The answer is the microphone's own for that
    /// very change, so a later press cannot take its place. A toggle while
    /// it opens or closes changes nothing and answers what that came to; a
    /// stop or a cancel gives up on an opening, and a start is refused
    /// while the last recording closes.
    pub async fn press(&self, press: Press) -> Answer {
        let (answer, pressed) = oneshot::channel();
        let _ = self.inputs.send(Input::Press(press, Some(answer)));
        pressed.await.unwrap_or(Ok(NOTHING))
    }

    /// The app is quitting: play again the media a recording under way
    /// paused, and wait a moment for that. The recorder finishes the file
    /// itself, and the next launch lists it as audio with no note.
    pub fn shutdown(&self) {
        let (done, resumed) = oneshot::channel();
        if self.inputs.send(Input::Quit(done)).is_ok() {
            tauri::async_runtime::block_on(async {
                let _ = tokio::time::timeout(QUIT, resumed).await;
            });
        }
    }
}

/// The microphone's hands in the app: the recorder plugin, the system's
/// media controls, the windows and `settings.json`.
struct Desktop<R: Runtime> {
    app: AppHandle<R>,
    data: PathBuf,
}

impl<R: Runtime> Hands for Desktop<R> {
    fn settings(&self) -> Result<Settings, String> {
        Settings::read(&self.data)
    }

    fn pause_media(&self) -> impl Future<Output = Vec<String>> + Send {
        media::pause_playback()
    }

    fn resume_media(&self, paused: Vec<String>) -> impl Future<Output = ()> + Send + use<R> {
        async move {
            if !paused.is_empty() {
                media::resume_playback(paused).await;
            }
        }
    }

    fn open(&self, id: &str, device: Option<&str>, signals: Signals) -> Result<(), RecorderError> {
        tauri_plugin_epicenter_recorder::record(&self.app, &self.data, id, device, signals)
    }

    fn close(&self) -> Result<StoppedRecording, RecorderError> {
        tauri_plugin_epicenter_recorder::finish(&self.app)
    }

    fn sound(&self, sound: Sound) {
        sounds::play(sound);
    }

    fn say(&self, microphone: &Microphone) {
        let _ = self.app.emit(MICROPHONE, microphone);
    }
}

/// Start the microphone for the app, idle, handing what it records to `worker`.
pub fn start<R: Runtime>(
    app: &AppHandle<R>,
    worker: Worker,
    shortcuts: Shortcuts,
) -> Result<Engine, String> {
    let hands = Arc::new(Desktop {
        app: app.clone(),
        data: files::data_dir(app)?,
    });
    Ok(Engine::start(hands, worker, shortcuts))
}

/// The microphone now. Every change after is the event `microphone`.
#[tauri::command]
#[specta::specta]
pub fn microphone_read(engine: State<'_, Engine>) -> Microphone {
    engine.read()
}

/// Press the microphone (`Engine::press`): start, stop, toggle or cancel.
/// Answers once it is listening or idle, with the recording's id. An error
/// is a press that left no recording with a note.
#[tauri::command]
#[specta::specta]
pub async fn microphone_press(
    engine: State<'_, Engine>,
    press: Press,
) -> Result<Pressed, NotRecorded> {
    engine.press(press).await
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Mutex;

    use tauri_plugin_epicenter_recorder::EndedReason;

    use super::*;
    use crate::recordings::Recording;
    use crate::shortcuts::tests::Keyboard;
    use crate::worker::{Folder, Job, Outcome, Told, Work};

    /// A step of the fake recorder that waits to be let through.
    #[derive(Default)]
    pub(crate) struct Gate(Mutex<Option<std::sync::mpsc::Receiver<()>>>);

    impl Gate {
        /// Hold the next pass until the returned sender is dropped.
        pub(crate) fn shut(&self) -> std::sync::mpsc::Sender<()> {
            let (open, opened) = std::sync::mpsc::channel();
            *self.0.lock().unwrap() = Some(opened);
            open
        }

        fn pass(&self) {
            let waiting = self.0.lock().unwrap().take();
            if let Some(waiting) = waiting {
                let _ = waiting.recv();
            }
        }
    }

    /// The microphone's hands with no hardware: a recorder that writes a
    /// real file in the folder, and a log of everything else asked.
    pub(crate) struct Fake {
        recordings: PathBuf,
        settings: Mutex<Result<Settings, String>>,
        /// Why the microphone will not open, when it will not.
        pub(crate) refuses: Mutex<Option<RecorderError>>,
        /// Why the file cannot be finished, when it cannot.
        unfinished: Mutex<Option<RecorderError>>,
        pub(crate) opening: Gate,
        closing: Gate,
        /// The recording under way: its id, and where its signals go.
        held: Mutex<Option<(String, Signals)>>,
        log: Mutex<Vec<String>>,
        /// Every state the windows were told.
        said: Mutex<Vec<Microphone>>,
    }

    impl Fake {
        fn note(&self, entry: impl Into<String>) {
            self.log.lock().unwrap().push(entry.into());
        }

        pub(crate) fn log(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }

        /// Where the recording under way sends its signals.
        fn signals(&self) -> Signals {
            self.held.lock().unwrap().as_ref().unwrap().1.clone()
        }

        /// How many times the windows were told the microphone is idle.
        fn idles(&self) -> usize {
            let said = self.said.lock().unwrap();
            said.iter()
                .filter(|said| **said == Microphone::Idle)
                .count()
        }
    }

    impl Hands for Fake {
        fn settings(&self) -> Result<Settings, String> {
            self.settings.lock().unwrap().clone()
        }

        fn pause_media(&self) -> impl Future<Output = Vec<String>> + Send {
            self.note("pause media");
            async { vec!["music".to_string()] }
        }

        fn resume_media(&self, paused: Vec<String>) -> impl Future<Output = ()> + Send + use<> {
            if !paused.is_empty() {
                self.note(format!("resume {}", paused.join(" ")));
            }
            async {}
        }

        fn open(
            &self,
            id: &str,
            device: Option<&str>,
            signals: Signals,
        ) -> Result<(), RecorderError> {
            if let Some(refusal) = self.refuses.lock().unwrap().take() {
                return Err(refusal);
            }
            self.note(format!("open {}", device.unwrap_or("default")));
            std::fs::write(self.recordings.join(format!("{id}.webm")), "audio").unwrap();
            *self.held.lock().unwrap() = Some((id.to_string(), signals));
            // It records from here, and may signal, before this answers.
            self.opening.pass();
            Ok(())
        }

        fn close(&self) -> Result<StoppedRecording, RecorderError> {
            self.closing.pass();
            let held = self.held.lock().unwrap().take();
            let (id, _) = held.expect("a recording is open");
            self.note("close");
            match self.unfinished.lock().unwrap().take() {
                Some(error) => Err(error),
                None => Ok(StoppedRecording {
                    id,
                    duration_ms: 4200,
                }),
            }
        }

        fn sound(&self, sound: Sound) {
            self.note(format!("sound {sound:?}"));
        }

        fn say(&self, microphone: &Microphone) {
            self.said.lock().unwrap().push(microphone.clone());
        }
    }

    /// A microphone over a fresh temporary folder, with the worker's queue
    /// to read what was handed over.
    pub(crate) struct World {
        pub(crate) dir: tempfile::TempDir,
        pub(crate) hands: Arc<Fake>,
        pub(crate) folder: Arc<Folder>,
        pub(crate) engine: Engine,
        /// The system's shortcuts, to read which keys are held.
        keys: Arc<Keyboard>,
        pub(crate) worker: Worker,
        pub(crate) handed: mpsc::UnboundedReceiver<Work>,
        /// Every outcome the windows were told, in order.
        pub(crate) outcomes: Arc<Mutex<Vec<Outcome>>>,
    }

    pub(crate) fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let hands = Arc::new(Fake {
            recordings: dir.path().to_path_buf(),
            settings: Mutex::new(Ok(Settings::default())),
            refuses: Mutex::default(),
            unfinished: Mutex::default(),
            opening: Gate::default(),
            closing: Gate::default(),
            held: Mutex::default(),
            log: Mutex::default(),
            said: Mutex::default(),
        });
        let outcomes = Arc::new(Mutex::new(Vec::new()));
        let told = outcomes.clone();
        let folder = Arc::new(Folder::new(
            dir.path().to_path_buf(),
            Box::new(move |said| {
                if let Told::Outcome(Some(outcome)) = said {
                    told.lock().unwrap().push(outcome.clone());
                }
            }),
        ));
        let (work, handed) = mpsc::unbounded_channel();
        let worker = Worker {
            folder: folder.clone(),
            work,
        };
        // As the app starts: the settings' shortcuts are held before a press.
        let keys = Arc::new(Keyboard::default());
        let shortcuts = Shortcuts::new(keys.clone());
        shortcuts.settings(&Settings::default());
        let engine = Engine::start(hands.clone(), worker.clone(), shortcuts);
        World {
            dir,
            hands,
            folder,
            engine,
            keys,
            worker,
            handed,
            outcomes,
        }
    }

    pub(crate) fn wait<T>(what: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(5), what)
                .await
                .expect("the microphone answers in time")
        })
    }

    /// Wait until `ready`, looking every few milliseconds.
    pub(crate) fn eventually(ready: impl Fn() -> bool) {
        let started = Instant::now();
        while !ready() {
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "it never happened"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Long enough for the microphone's task to have taken what was sent.
    fn a_moment() {
        std::thread::sleep(Duration::from_millis(50));
    }

    impl World {
        fn with(self, change: impl FnOnce(&mut Settings)) -> Self {
            change(self.hands.settings.lock().unwrap().as_mut().unwrap());
            self
        }

        fn press(&self, press: Press) -> Answer {
            wait(self.engine.press(press))
        }

        fn toggle(&self) -> Answer {
            self.press(Press::Toggle)
        }

        /// Press from another thread, as a caller that waits for its answer.
        fn pressing(&self, press: Press) -> std::thread::JoinHandle<Answer> {
            let engine = self.engine.clone();
            std::thread::spawn(move || wait(engine.press(press)))
        }

        fn toggling(&self) -> std::thread::JoinHandle<Answer> {
            self.pressing(Press::Toggle)
        }

        /// Wait until the microphone is `wanted`, a state it stays in.
        pub(crate) fn until(&self, wanted: impl Fn(&Microphone) -> bool) -> Microphone {
            let mut state = self.engine.state.clone();
            wait(async { state.wait_for(wanted).await.unwrap().clone() })
        }

        fn until_listening(&self) {
            self.until(|microphone| matches!(microphone, Microphone::Listening { .. }));
        }

        /// Do `press`, wait until the microphone is next idle, and answer
        /// what the windows were told the press came to.
        fn idle_after(&self, press: impl FnOnce()) -> Option<Outcome> {
            let (idles, came) = (self.hands.idles(), self.outcomes.lock().unwrap().len());
            press();
            eventually(|| self.hands.idles() > idles);
            let outcome = self.outcomes.lock().unwrap().get(came).cloned();
            outcome
        }

        /// The files in the folder, sorted.
        fn files(&self) -> Vec<String> {
            let mut names: Vec<String> = std::fs::read_dir(self.dir.path())
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        }

        /// The recording handed to the worker, if one was.
        fn job(&mut self) -> Option<Job> {
            match self.handed.try_recv() {
                Ok(Work::Recording(job)) => Some(job),
                _ => None,
            }
        }

        fn note(&self, id: &str) -> Option<Recording> {
            crate::recordings::read(self.dir.path(), &[id.to_string()])
                .unwrap()
                .pop()
                .map(|note| note.recording)
        }
    }

    /// Whether a press was answered that the microphone records now.
    fn recording(pressed: Answer) -> bool {
        pressed.is_ok_and(|pressed| pressed.recording && pressed.id.is_some())
    }

    /// The outcome that says the recording `id` was handed to the worker.
    fn handed_over(id: &str) -> Outcome {
        Outcome::Recording {
            id: id.to_string(),
            recording: Recording::Transcribing { duration_ms: 4200 },
        }
    }

    fn ended(reason: EndedReason) -> RecordingSignal {
        RecordingSignal::Ended { reason }
    }

    #[test]
    fn a_press_records_and_the_next_hands_the_recording_to_the_worker() {
        let mut world = world().with(|settings| {
            settings.microphone = Some("usb".to_string());
            settings.output_sounds = true;
            settings.output_pause_media = true;
            settings.output_paste = true;
        });
        assert_eq!(world.engine.read(), Microphone::Idle);
        let started = world.toggle().unwrap();
        assert!(started.recording);
        assert!(matches!(
            world.engine.read(),
            Microphone::Listening {
                trigger: Trigger::Toggle,
                silent: false,
                ..
            }
        ));
        // The settings changed while it records: this recording keeps the
        // ones it started with.
        world
            .hands
            .settings
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .output_paste = false;

        let stopped = world.toggle().unwrap();
        let id = stopped.id.clone().expect("the recording's id is answered");
        assert!(!stopped.recording);
        // The press that started it answered the same id.
        assert_eq!(started.id.as_deref(), Some(id.as_str()));
        assert!(crate::recordings::recorded_at(&id).is_some(), "{id}");
        assert_eq!(world.engine.read(), Microphone::Idle);
        // The windows are told once which recording the press made.
        assert_eq!(*world.outcomes.lock().unwrap(), [handed_over(&id)]);
        // Its note is written before the press answers.
        assert_eq!(
            world.note(&id),
            Some(Recording::Transcribing { duration_ms: 4200 })
        );
        let job = world.job().expect("the worker has it");
        assert_eq!((job.id.as_str(), job.duration_ms), (id.as_str(), 4200));
        assert_eq!((job.ended, job.again), (None, false));
        assert!(job.settings.unwrap().output_paste);
        // Media pauses before the microphone opens and before any sound.
        assert_eq!(
            world.hands.log(),
            [
                "pause media",
                "open usb",
                "sound Start",
                "close",
                "resume music",
                "sound Stop"
            ]
        );
    }

    #[test]
    fn start_never_stops_a_recording_and_stop_never_starts_one() {
        let mut world = world();
        assert_eq!(world.press(Press::Stop), Ok(NOTHING));
        assert_eq!(world.engine.read(), Microphone::Idle);
        let started = world.press(Press::Start).unwrap();
        assert!(started.recording && started.id.is_some());
        // Recording already: it goes on, and the answer is the same recording.
        assert_eq!(world.press(Press::Start), Ok(started.clone()));
        let stopped = world.press(Press::Stop).unwrap();
        assert_eq!((stopped.recording, &stopped.id), (false, &started.id));
        assert_eq!(world.press(Press::Stop), Ok(NOTHING));
        assert_eq!(world.hands.log(), ["open default", "close"]);
        assert_eq!(world.job().map(|job| job.id), started.id);
    }

    /// A script that starts and then stops must never leave the microphone
    /// open, however slowly the device answers.
    #[test]
    fn a_stop_while_it_opens_gives_up_on_the_recording() {
        let mut world = world();
        let open = world.hands.opening.shut();
        let starting = world.pressing(Press::Start);
        world.until(|microphone| *microphone == Microphone::Opening);
        let stopping = world.pressing(Press::Stop);
        a_moment();
        assert_eq!(world.idle_after(|| drop(open)), None);
        assert_eq!(starting.join().unwrap(), Ok(NOTHING));
        assert_eq!(stopping.join().unwrap(), Ok(NOTHING));
        assert!(world.files().is_empty(), "{:?}", world.files());
        assert!(world.job().is_none());
        assert_eq!(world.hands.log(), ["open default", "close"]);
    }

    /// Answered what the closing came to, a start would read as done with
    /// nothing recording.
    #[test]
    fn a_start_while_it_closes_is_refused_and_the_recording_closing_is_kept() {
        let mut world = world();
        world.toggle().unwrap();
        let close = world.hands.closing.shut();
        let stopping = world.pressing(Press::Stop);
        world.until(|microphone| *microphone == Microphone::Closing);
        let refused = world.press(Press::Start).unwrap_err();
        assert_eq!(refused.name, NotRecordedName::NotStarted);
        assert_eq!(world.engine.read(), Microphone::Closing);
        drop(close);
        let id = stopping.join().unwrap().unwrap().id.unwrap();
        // The refusal is the caller's alone: the windows hear the recording.
        assert_eq!(*world.outcomes.lock().unwrap(), [handed_over(&id)]);
        assert_eq!(world.job().unwrap().id, id);
        assert!(recording(world.press(Press::Start)));
    }

    #[test]
    fn a_press_while_it_opens_changes_nothing_and_answers_what_the_opening_came_to() {
        let world = world();
        let open = world.hands.opening.shut();
        let first = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        let second = world.toggling();
        world.engine.key(ShortcutName::Hold, true);
        a_moment();
        assert_eq!(world.engine.read(), Microphone::Opening);
        drop(open);
        let first = first.join().unwrap();
        assert_eq!(second.join().unwrap(), first, "one recording, one id");
        assert!(recording(first));
        assert_eq!(
            world.hands.log(),
            ["open default"],
            "opened once, never stopped"
        );
    }

    #[test]
    fn a_press_while_it_closes_changes_nothing_and_answers_the_recording() {
        let mut world = world();
        world.toggle().unwrap();
        let close = world.hands.closing.shut();
        let first = world.toggling();
        world.until(|microphone| *microphone == Microphone::Closing);
        let second = world.toggling();
        let cancelling = world.pressing(Press::Cancel);
        a_moment();
        drop(close);
        let stopped = first.join().unwrap().unwrap();
        assert!(stopped.id.is_some());
        assert_eq!(second.join().unwrap().unwrap(), stopped);
        // The cancel came too late to throw it away, and says so.
        assert_eq!(cancelling.join().unwrap().unwrap(), stopped);
        assert!(world.job().is_some());
        assert!(world.job().is_none(), "handed over once");
        assert_eq!(world.hands.log(), ["open default", "close"]);
    }

    /// Opening may wait on a person, or on a device that never answers:
    /// cancel gives up on it, and the music plays again at once.
    #[test]
    fn cancel_while_it_opens_gives_up_and_plays_the_music_again_before_the_device_answers() {
        let mut world = world().with(|settings| {
            settings.output_sounds = true;
            settings.output_pause_media = true;
        });
        let open = world.hands.opening.shut();
        let waiting = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        let cancelling = world.pressing(Press::Cancel);
        eventually(|| world.hands.log().len() == 3);
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "resume music"]
        );
        assert_eq!(world.engine.read(), Microphone::Opening);
        // The device answers at last: what it recorded is thrown away.
        assert_eq!(world.idle_after(|| drop(open)), None);
        assert_eq!(cancelling.join().unwrap(), Ok(NOTHING));
        assert_eq!(waiting.join().unwrap(), Ok(NOTHING));
        assert!(world.files().is_empty(), "{:?}", world.files());
        assert!(world.job().is_none());
        // No sound either way, and nothing left to play again.
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "resume music", "close"]
        );
    }

    #[test]
    fn a_hold_let_go_while_it_opens_records_nothing() {
        let mut world = world().with(|settings| settings.output_sounds = true);
        let open = world.hands.opening.shut();
        world.engine.key(ShortcutName::Hold, true);
        world.until(|microphone| *microphone == Microphone::Opening);
        world.engine.key(ShortcutName::Hold, false);
        a_moment();
        assert_eq!(world.idle_after(|| drop(open)), None);
        assert!(world.files().is_empty(), "{:?}", world.files());
        assert!(world.job().is_none());
        assert_eq!(world.hands.log(), ["open default", "close"]);
    }

    #[test]
    fn a_hold_records_while_the_keys_are_down_and_a_tap_is_thrown_away() {
        let mut world = world().with(|settings| settings.output_sounds = true);
        world.engine.key(ShortcutName::Hold, true);
        world.until_listening();
        // Key repeat, and the other shortcut's release, change nothing.
        world.engine.key(ShortcutName::Hold, true);
        world.engine.key(ShortcutName::Toggle, false);
        let tapped = world.idle_after(|| world.engine.key(ShortcutName::Hold, false));
        assert_eq!(tapped, None, "let go within the tap");
        assert!(world.files().is_empty());
        assert!(world.job().is_none());
        assert_eq!(world.hands.log(), ["open default", "sound Start", "close"]);

        world.engine.key(ShortcutName::Hold, true);
        world.until_listening();
        std::thread::sleep(TAP + Duration::from_millis(50));
        let Some(Outcome::Recording { id, .. }) =
            world.idle_after(|| world.engine.key(ShortcutName::Hold, false))
        else {
            panic!("a hold longer than a tap is kept");
        };
        assert_eq!(world.job().unwrap().id, id);
        assert_eq!(world.files(), [format!("{id}.md"), format!("{id}.webm")]);
    }

    #[test]
    fn a_toggle_recording_ignores_the_hold_keys_coming_up() {
        let world = world();
        world.toggle().unwrap();
        world.engine.key(ShortcutName::Hold, true);
        world.engine.key(ShortcutName::Hold, false);
        a_moment();
        assert!(matches!(world.engine.read(), Microphone::Listening { .. }));
    }

    #[test]
    fn cancel_deletes_what_was_recorded_and_hands_nothing_over() {
        let mut world = world().with(|settings| {
            settings.output_sounds = true;
            settings.output_pause_media = true;
        });
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        world.toggle().unwrap();
        assert_eq!(
            world.files().len(),
            1,
            "the audio is there while it records"
        );
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        assert_eq!(world.engine.read(), Microphone::Idle);
        assert!(world.files().is_empty());
        assert!(world.job().is_none());
        assert!(world.outcomes.lock().unwrap().is_empty());
        // No stop sound: nothing was kept.
        assert_eq!(
            world.hands.log(),
            [
                "pause media",
                "open default",
                "sound Start",
                "close",
                "resume music"
            ]
        );
        // The Escape shortcut is the same press.
        world.toggle().unwrap();
        assert_eq!(
            world.idle_after(|| world.engine.key(ShortcutName::Cancel, true)),
            None
        );
        assert!(world.files().is_empty());
    }

    /// Held while idle, Escape would be taken from every other app.
    #[test]
    fn escape_is_held_while_it_opens_and_listens_and_let_go_on_every_way_out() {
        const TOGGLE: &str = "CommandOrControl+Shift+Semicolon";
        let world = world();
        let escape = || world.keys.held().contains(&"Escape".to_string());
        assert_eq!(world.keys.held(), [TOGGLE]);

        // Stopped, and kept.
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        assert!(escape(), "held while it opens");
        drop(open);
        assert!(recording(starting.join().unwrap()));
        assert!(escape(), "held while it listens");
        let closing = world.hands.closing.shut();
        let stopping = world.toggling();
        world.until(|microphone| *microphone == Microphone::Closing);
        assert!(!escape(), "let go as it closes");
        drop(closing);
        stopping.join().unwrap().unwrap();
        assert_eq!(world.keys.held(), [TOGGLE]);

        // Cancelled, by Escape itself.
        world.toggle().unwrap();
        assert!(escape());
        world.idle_after(|| world.engine.key(ShortcutName::Cancel, true));
        assert!(!escape(), "let go after a cancel");

        // Hold to talk let go.
        world.engine.key(ShortcutName::Hold, true);
        world.until_listening();
        assert!(escape());
        world.idle_after(|| world.engine.key(ShortcutName::Hold, false));
        assert!(!escape(), "let go after a hold");

        // The microphone is unplugged.
        world.toggle().unwrap();
        assert!(escape());
        let signals = world.hands.signals();
        world.idle_after(|| signals(ended(EndedReason::DeviceDisconnected)));
        assert!(!escape(), "let go when the microphone is lost");

        // The microphone will not open.
        *world.hands.refuses.lock().unwrap() = Some(RecorderError::PermissionDenied {
            message: "Microphone access is off".to_string(),
        });
        world.toggle().unwrap_err();
        assert!(!escape(), "let go when it will not open");

        // Given up on while it opens: let go before the device answers,
        // which it may never do.
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        assert!(escape());
        world.engine.key(ShortcutName::Cancel, true);
        eventually(|| !escape());
        assert_eq!(world.engine.read(), Microphone::Opening);
        world.idle_after(|| drop(open));
        assert_eq!(starting.join().unwrap(), Ok(NOTHING));
        assert_eq!(world.keys.held(), [TOGGLE]);
    }

    #[test]
    fn escape_is_never_held_when_the_setting_is_off() {
        let world = world().with(|settings| settings.shortcut_escape_cancels = false);
        world.toggle().unwrap();
        assert_eq!(world.keys.held(), ["CommandOrControl+Shift+Semicolon"]);
    }

    /// Nothing watches `settings.json`: a recording's own reading of it is
    /// when a shortcut edited there by hand is first held.
    #[test]
    fn a_shortcut_edited_in_the_file_is_held_from_the_next_recording() {
        let world = world().with(|settings| {
            settings.shortcut_toggle = "Alt+KeyA".to_string();
            settings.shortcut_hold = "Alt+Space".to_string();
        });
        assert_eq!(world.keys.held(), ["CommandOrControl+Shift+Semicolon"]);
        world.toggle().unwrap();
        assert_eq!(world.keys.held(), ["Alt+KeyA", "Alt+Space", "Escape"]);
        world.toggle().unwrap();
        assert_eq!(world.keys.held(), ["Alt+KeyA", "Alt+Space"]);
    }

    #[test]
    fn a_microphone_lost_while_recording_keeps_what_it_captured_and_says_why() {
        let mut world = world().with(|settings| settings.output_pause_media = true);
        world.toggle().unwrap();
        let signals = world.hands.signals();
        let lost = world.idle_after(|| {
            signals(ended(EndedReason::DeviceDisconnected));
            // cpal may say it more than once.
            signals(ended(EndedReason::DeviceDisconnected));
        });
        let Some(Outcome::Recording { id, .. }) = lost else {
            panic!("the recording is handed over: {lost:?}");
        };
        assert_eq!(
            world.job().unwrap().ended,
            Some(Ended::MicrophoneDisconnected)
        );
        assert!(world.job().is_none());
        assert!(world.note(&id).is_some());
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "close", "resume music"]
        );
    }

    /// The recorder can end a recording before the microphone's task has
    /// taken the news that it opened.
    #[test]
    fn a_microphone_lost_as_it_opens_is_still_kept_with_why() {
        let mut world = world();
        let open = world.hands.opening.shut();
        world.engine.key(ShortcutName::Toggle, true);
        eventually(|| world.hands.held.lock().unwrap().is_some());
        // The signal is queued ahead of `Opened`.
        world.hands.signals()(ended(EndedReason::PermissionRevoked));
        let lost = world.idle_after(|| drop(open));
        assert!(matches!(lost, Some(Outcome::Recording { .. })));
        assert_eq!(world.job().unwrap().ended, Some(Ended::MicrophoneAccessOff));
    }

    /// Stopping writes the last second, which is when a full disk shows.
    #[test]
    fn a_microphone_lost_while_it_closes_still_reaches_the_note() {
        let mut world = world();
        world.toggle().unwrap();
        let signals = world.hands.signals();
        let close = world.hands.closing.shut();
        let stopping = world.toggling();
        world.until(|microphone| *microphone == Microphone::Closing);
        signals(ended(EndedReason::StorageFailed));
        drop(close);
        assert!(stopping.join().unwrap().unwrap().id.is_some());
        assert_eq!(world.job().unwrap().ended, Some(Ended::DiskFull));
    }

    /// The recorder may say a recording ended a moment after it was
    /// stopped, when the next is already under way.
    #[test]
    fn what_a_stopped_recording_says_late_does_not_touch_the_next_one() {
        let mut world = world();
        world.toggle().unwrap();
        let stale = world.hands.signals();
        world.toggle().unwrap();
        world.job();
        world.toggle().unwrap();
        stale(ended(EndedReason::DeviceDisconnected));
        stale(RecordingSignal::Level { level: 0.5 });
        a_moment();
        assert!(matches!(
            world.engine.read(),
            Microphone::Listening { level, .. } if level == 0.0
        ));
        world.toggle().unwrap();
        assert_eq!(world.job().unwrap().ended, None);
    }

    /// A full disk ends the recording, and then its note cannot be written
    /// either: the audio stays, and the press says both.
    #[cfg(unix)]
    #[test]
    fn a_full_disk_that_refuses_the_note_too_keeps_the_audio_and_says_so() {
        use std::os::unix::fs::PermissionsExt;
        let mut world = world();
        world.toggle().unwrap();
        let audio = world.files();
        let signals = world.hands.signals();
        let locked = std::fs::Permissions::from_mode(0o555);
        std::fs::set_permissions(world.dir.path(), locked).unwrap();
        let last = world.idle_after(|| signals(ended(EndedReason::StorageFailed)));
        std::fs::set_permissions(world.dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let Some(Outcome::Failed { failure }) = last else {
            panic!("the note could not be written: {last:?}");
        };
        assert_eq!(failure.name, NotRecordedName::NotSaved);
        assert_eq!(failure.ended, Some(Ended::DiskFull));
        assert!(world.job().is_none());
        assert_eq!(world.files(), audio, "the audio is kept, with no note");
        // It is a recording in the list now, with no note, to transcribe later.
        assert_eq!(world.folder.list().unwrap().len(), 1);
        assert!(recording(world.toggle()));
    }

    #[test]
    fn a_microphone_that_will_not_open_is_the_press_s_failure_and_the_next_press_tries_again() {
        let mut world = world().with(|settings| settings.output_pause_media = true);
        *world.hands.refuses.lock().unwrap() = Some(RecorderError::PermissionDenied {
            message: "Microphone access is off".to_string(),
        });
        let failure = world.toggle().unwrap_err();
        assert_eq!(
            failure,
            NotRecorded {
                name: NotRecordedName::NotStarted,
                message: "Microphone access is off".to_string(),
                ended: None
            }
        );
        assert_eq!(world.engine.read(), Microphone::Idle);
        // The windows are told once, and nothing is kept to say again.
        assert_eq!(
            *world.outcomes.lock().unwrap(),
            [Outcome::Failed { failure }]
        );
        assert!(world.job().is_none());
        // No sound, and what was paused plays again.
        eventually(|| world.hands.log() == ["pause media", "resume music"]);
        eventually(|| world.files().is_empty());
        assert!(recording(world.toggle()));
        assert_eq!(world.outcomes.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_file_that_cannot_be_finished_is_handed_over_as_it_is() {
        let mut world = world();
        world.toggle().unwrap();
        *world.hands.unfinished.lock().unwrap() = Some(RecorderError::Failed {
            message: "the disk refused the last second".to_string(),
        });
        let id = world.toggle().unwrap().id.unwrap();
        assert_eq!(
            world.note(&id),
            Some(Recording::Transcribing { duration_ms: 0 })
        );
        assert_eq!(world.job().unwrap().duration_ms, 0);
    }

    #[test]
    fn settings_that_cannot_be_read_still_record_and_the_worker_is_told() {
        let mut world = world();
        *world.hands.settings.lock().unwrap() = Err("settings.json is not an object".to_string());
        world.toggle().unwrap();
        world.toggle().unwrap();
        assert_eq!(
            world.job().unwrap().settings,
            Err("settings.json is not an object".to_string())
        );
        assert_eq!(world.hands.log(), ["open default", "close"]);
    }

    /// Its audio grows in the folder from the first second, and is no
    /// recording yet: listed, it could be transcribed part way, and the
    /// whole of it then never would be.
    #[test]
    fn the_recording_under_way_is_not_listed_and_cannot_be_transcribed() {
        let world = world();
        world.toggle().unwrap();
        let audio = world.files().pop().unwrap();
        let id = audio.strip_suffix(".webm").unwrap();
        assert!(world.folder.list().unwrap().is_empty());
        assert_eq!(
            world.folder.begin_again(id),
            Err("This recording is still being recorded.".to_string())
        );
        world.toggle().unwrap();
        let listed = world.folder.list().unwrap();
        assert_eq!(listed.len(), 1);
        assert!(listed[0].busy && listed[0].note.is_some());
    }

    #[test]
    fn levels_reach_the_state_and_a_stretch_of_silence_is_pointed_out() {
        let world = world();
        world.toggle().unwrap();
        let signals = world.hands.signals();
        signals(RecordingSignal::Level { level: 0.25 });
        let heard = world.until(
            |microphone| matches!(microphone, Microphone::Listening { level, .. } if *level == 0.25),
        );
        assert!(matches!(heard, Microphone::Listening { silent: false, .. }));
        std::thread::sleep(QUIET + Duration::from_millis(40));
        signals(RecordingSignal::Level { level: 0.0 });
        world.until(|microphone| matches!(microphone, Microphone::Listening { silent: true, .. }));
        signals(RecordingSignal::Level { level: 0.25 });
        world.until(|microphone| matches!(microphone, Microphone::Listening { silent: false, .. }));
    }

    /// Quitting mid-recording must not leave the music paused. The recorder
    /// finishes the file itself.
    #[test]
    fn quitting_while_it_records_plays_the_music_again_once() {
        let world = world().with(|settings| settings.output_pause_media = true);
        world.engine.shutdown();
        assert!(world.hands.log().is_empty(), "nothing was paused");
        world.toggle().unwrap();
        world.engine.shutdown();
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "resume music"]
        );
        // Were the app to live on, nothing is played a second time.
        world.toggle().unwrap();
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "resume music", "close"]
        );
    }
}
