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
//! with it after.
//!
//! Every change is the event `microphone`, to every window; a window that
//! missed some reads the state with `microphone_read`. The windows hold no
//! copy to disagree with it.

use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime, State};
use tauri_plugin_epicenter_recorder::{RecorderError, RecordingSignal, Signals, StoppedRecording};
use tokio::sync::{mpsc, oneshot, watch};

use crate::settings::Settings;
use crate::worker::{Ended, Worker};
use crate::{files, media, recordings};

/// The event every change of the microphone sends to every window, with
/// `Microphone`.
pub const MICROPHONE: &str = "microphone";

/// The event that has the main window play the start or the stop sound,
/// with `Sound`.
pub const MICROPHONE_SOUND: &str = "microphone-sound";

/// A hold-to-talk press let go sooner than this after the microphone opened
/// was a slip of the hand, and is thrown away.
const TAP: Duration = Duration::from_millis(300);

/// How long a recording may send only silence before the screens say so.
const QUIET: Duration = Duration::from_secs(3);

/// A level above this is sound. A microphone that sends nothing louder (a
/// muted one, or one that sends digital silence, about -91 dB) is worth
/// pointing out.
const HEARD: f32 = 0.0005;

/// The microphone.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Microphone {
    /// Closed. `last` is what the last press came to, until the next one.
    Idle { last: Option<Last> },
    /// Asking for access and opening the device. A press here changes nothing.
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

/// What the last press came to.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Last {
    /// The recording `id` is the worker's now, and its note says the rest.
    Recorded { id: String },
    /// No recording has a note to say what happened, so this does.
    Failed { failure: NotRecorded },
}

/// Why a press left no recording with a note.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct NotRecorded {
    pub name: NotRecordedName,
    /// The cause's own message.
    pub message: String,
    /// Why the microphone ended the recording on its own, when it did.
    pub ended: Option<Ended>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub enum NotRecordedName {
    /// No microphone is connected, or the chosen one is not: another can
    /// be chosen in the settings.
    NoMicrophone,
    /// The microphone did not open.
    NotStarted,
    /// The recording's note could not be written. Its audio is kept.
    NotSaved,
    /// A cancelled recording's audio could not be deleted.
    NotDiscarded,
}

/// The sound that marks a recording starting or stopping.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Sound {
    Start,
    Stop,
}

/// What `microphone_toggle` answers: whether the microphone records now,
/// and the id of the recording it handed to the worker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Toggled {
    pub recording: bool,
    pub id: Option<String>,
}

/// What `microphone_cancel` answers: whether there was a recording to throw away.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Cancelled {
    pub cancelled: bool,
}

/// Everything the microphone does outside its own state and the folder, so
/// a test can stand in for the recorder, the media controls, the sounds,
/// the windows and the settings file.
pub trait Hands: Send + Sync + 'static {
    /// The settings as the file holds them now.
    fn settings(&self) -> Result<Settings, String>;
    /// Pause what is playing, and answer what to hand `resume_media`.
    fn pause_media(&self) -> impl Future<Output = Vec<String>> + Send;
    /// Play again what `pause_media` paused.
    fn resume_media(&self, paused: Vec<String>);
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

/// A press that is not a key held down.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Press {
    /// Start recording, or stop and keep it.
    Toggle,
    /// Stop and throw away what was recorded.
    Cancel,
}

/// What the microphone's task takes from its channel.
enum Input {
    /// A press; `changed` hears whether it changed anything.
    Press(Press, Option<oneshot::Sender<bool>>),
    /// The hold-to-talk keys went down, or came up.
    Hold(bool),
    /// The opening finished, with the settings it read and what it paused.
    Opened {
        opened: Result<(), RecorderError>,
        settings: Box<Result<Settings, String>>,
        paused: Vec<String>,
    },
    /// The recorder said something about the recording `id`.
    Signal(String, RecordingSignal),
    /// The closing finished: what the press came to.
    Closed(Option<Last>),
}

/// The recording under way, from the press that started it.
struct Take {
    id: String,
    trigger: Trigger,
    /// The settings read as it started, or why they could not be read.
    settings: Result<Settings, String>,
    /// What media pause paused, to play again after.
    paused: Vec<String>,
    /// When the microphone opened.
    opened_at: Instant,
    /// When the microphone last sent sound.
    heard_at: Instant,
    /// Why the recorder ended it before `Opened` was taken, if it did.
    ended: Option<Ended>,
    /// Whether the stop sound plays as it closes.
    stop_sound: bool,
}

struct Machine<H: Hands> {
    hands: Arc<H>,
    worker: Worker,
    inputs: mpsc::UnboundedSender<Input>,
    state: watch::Sender<Microphone>,
    /// Whether the hold-to-talk keys are down now.
    holding: bool,
    /// The recording from its press until its closing finishes.
    take: Option<Take>,
}

/// The settings a recording uses for the microphone itself: the ones read,
/// or the defaults when the file could not be read. The worker is handed
/// the error, and transcribes nothing.
fn or_default(settings: &Result<Settings, String>) -> Settings {
    settings.clone().unwrap_or_default()
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

impl<H: Hands> Machine<H> {
    fn set(&self, microphone: Microphone) {
        self.hands.say(&microphone);
        self.state.send_replace(microphone);
    }

    fn handle(&mut self, input: Input) {
        let state = self.state.borrow().clone();
        match (input, state) {
            (Input::Press(press, changed), state) => {
                let acted = match (press, state) {
                    (Press::Toggle, Microphone::Idle { .. }) => {
                        self.open(Trigger::Toggle);
                        true
                    }
                    (Press::Toggle, Microphone::Listening { .. }) => {
                        self.close(true);
                        true
                    }
                    (Press::Cancel, Microphone::Listening { .. }) => {
                        self.close(false);
                        true
                    }
                    _ => false,
                };
                if let Some(changed) = changed {
                    let _ = changed.send(acted);
                }
            }
            (Input::Hold(down), state) => {
                self.holding = down;
                match state {
                    Microphone::Idle { .. } if down => self.open(Trigger::Hold),
                    Microphone::Listening {
                        trigger: Trigger::Hold,
                        ..
                    } if !down => {
                        let slip = self
                            .take
                            .as_ref()
                            .is_some_and(|take| take.opened_at.elapsed() < TAP);
                        self.close(!slip);
                    }
                    _ => {}
                }
            }
            (
                Input::Opened {
                    opened,
                    settings,
                    paused,
                },
                Microphone::Opening,
            ) => self.opened(opened, *settings, paused),
            (Input::Signal(id, signal), state) => self.signal(&id, signal, state),
            (Input::Closed(last), Microphone::Closing) => {
                if let Some(take) = self.take.take() {
                    self.hands.resume_media(take.paused);
                    if take.stop_sound {
                        self.hands.sound(Sound::Stop);
                    }
                }
                self.set(Microphone::Idle { last });
            }
            // A step's answer for a state the microphone already left.
            (Input::Opened { .. } | Input::Closed(_), _) => {}
        }
    }

    /// Start a recording: read the settings, pause media when they ask,
    /// and open the microphone, all off this task.
    fn open(&mut self, trigger: Trigger) {
        let id = recordings::time_id(now_ms());
        let now = Instant::now();
        self.take = Some(Take {
            id: id.clone(),
            trigger,
            settings: Err(String::new()),
            paused: Vec::new(),
            opened_at: now,
            heard_at: now,
            ended: None,
            stop_sound: false,
        });
        // From here until it stops, its growing audio is not a recording
        // the list shows or anyone can transcribe.
        self.worker.folder.record(&id);
        self.set(Microphone::Opening);
        let (hands, inputs) = (self.hands.clone(), self.inputs.clone());
        tauri::async_runtime::spawn(async move {
            let reading = hands.clone();
            let settings = tauri::async_runtime::spawn_blocking(move || reading.settings())
                .await
                .unwrap_or_else(|error| Err(error.to_string()));
            let using = or_default(&settings);
            // Before the microphone opens and before any sound of ours.
            let paused = if using.output_pause_media {
                hands.pause_media().await
            } else {
                Vec::new()
            };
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
            let _ = inputs.send(Input::Opened {
                opened,
                settings: Box::new(settings),
                paused,
            });
        });
    }

    fn opened(
        &mut self,
        opened: Result<(), RecorderError>,
        settings: Result<Settings, String>,
        paused: Vec<String>,
    ) {
        let Some(take) = self.take.as_mut() else {
            return;
        };
        if let Err(error) = opened {
            let take = self.take.take().expect("just read");
            self.hands.resume_media(paused);
            // Whatever the recorder left of a recording it could not start.
            if let Err(message) = self.worker.folder.discard(&take.id) {
                log::warn!("{message}");
            }
            let name = match error {
                RecorderError::NoInputDevice { .. } | RecorderError::InputUnavailable { .. } => {
                    NotRecordedName::NoMicrophone
                }
                _ => NotRecordedName::NotStarted,
            };
            return self.set(Microphone::Idle {
                last: Some(Last::Failed {
                    failure: NotRecorded {
                        name,
                        message: error.to_string(),
                        ended: None,
                    },
                }),
            });
        }
        let sounds = or_default(&settings).output_sounds;
        take.settings = settings;
        take.paused = paused;
        // Timed from here, when the microphone is open: the clock, the
        // silence, and a hold's length count what could be recorded.
        take.opened_at = Instant::now();
        take.heard_at = take.opened_at;
        let (trigger, ended) = (take.trigger, take.ended.is_some());
        self.set(Microphone::Listening {
            started_at: now_ms() as f64,
            trigger,
            level: 0.0,
            silent: false,
        });
        // Let go while the microphone was opening: nothing was said into it.
        if trigger == Trigger::Hold && !self.holding {
            return self.close(false);
        }
        if sounds {
            self.hands.sound(Sound::Start);
        }
        // The recorder ended it before this was taken: keep what there is.
        if ended {
            self.close(true);
        }
    }

    fn signal(&mut self, id: &str, signal: RecordingSignal, state: Microphone) {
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
                if level > HEARD {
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

    /// Stop the recording under way, off this task. Kept, it is handed to
    /// the worker, whose first write is its note; thrown away, its audio is
    /// deleted.
    fn close(&mut self, keep: bool) {
        let Some(take) = self.take.as_mut() else {
            return;
        };
        take.stop_sound = keep && or_default(&take.settings).output_sounds;
        let (id, ended, settings) = (take.id.clone(), take.ended, take.settings.clone());
        self.set(Microphone::Closing);
        let (hands, worker, inputs) =
            (self.hands.clone(), self.worker.clone(), self.inputs.clone());
        tauri::async_runtime::spawn(async move {
            let closing = id.clone();
            let last = tauri::async_runtime::spawn_blocking(move || {
                let id = closing;
                let stopped = hands.close();
                if let Err(error) = &stopped {
                    log::warn!("Recording {id} could not be finished: {error}");
                }
                if !keep {
                    let name = NotRecordedName::NotDiscarded;
                    return worker.folder.discard(&id).err().map(|message| NotRecorded {
                        name,
                        message,
                        ended: None,
                    });
                }
                // A file that could not be finished still holds what reached
                // the disk, so it is handed over all the same, its length
                // unknown.
                let duration_ms = stopped.map_or(0, |stopped| stopped.duration_ms);
                worker
                    .finish(&id, duration_ms, ended, settings)
                    .err()
                    .map(|message| NotRecorded {
                        name: NotRecordedName::NotSaved,
                        message,
                        ended,
                    })
            })
            .await
            .unwrap_or_else(|error| {
                Some(NotRecorded {
                    name: NotRecordedName::NotSaved,
                    message: error.to_string(),
                    ended: None,
                })
            });
            let last = match last {
                Some(failure) => Some(Last::Failed { failure }),
                None if keep => Some(Last::Recorded { id }),
                None => None,
            };
            let _ = inputs.send(Input::Closed(last));
        });
    }
}

/// The microphone as the app holds it: where presses go, and its state.
#[derive(Clone)]
pub struct Engine {
    inputs: mpsc::UnboundedSender<Input>,
    state: watch::Receiver<Microphone>,
}

impl Engine {
    /// Start the microphone's task, idle. It hands what it records to `worker`.
    pub fn start<H: Hands>(hands: Arc<H>, worker: Worker) -> Self {
        let (inputs, mut queue) = mpsc::unbounded_channel();
        let (state, read) = watch::channel(Microphone::Idle { last: None });
        let mut machine = Machine {
            hands,
            worker,
            inputs: inputs.clone(),
            state,
            holding: false,
            take: None,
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
    pub fn key(&self, name: &str, down: bool) {
        let input = match name {
            "hold" => Input::Hold(down),
            "toggle" if down => Input::Press(Press::Toggle, None),
            "cancel" if down => Input::Press(Press::Cancel, None),
            _ => return,
        };
        let _ = self.inputs.send(input);
    }

    /// Press, and answer whether the press changed anything and what the
    /// microphone settled as: listening or idle, once any opening or
    /// closing under way has finished.
    async fn press(&self, press: Press) -> (bool, Microphone) {
        let (changed, acted) = oneshot::channel();
        let _ = self.inputs.send(Input::Press(press, Some(changed)));
        let acted = acted.await.unwrap_or(false);
        let mut state = self.state.clone();
        let settled = state
            .wait_for(|microphone| !matches!(microphone, Microphone::Opening | Microphone::Closing))
            .await
            .map_or(Microphone::Idle { last: None }, |settled| settled.clone());
        (acted, settled)
    }

    /// Start a recording, or stop the one under way and hand it to the
    /// worker. Answers once the microphone is open, or the recording is
    /// handed over with its note written; a press while it opens or closes
    /// changes nothing and answers what that came to.
    pub async fn toggle(&self) -> Result<Toggled, NotRecorded> {
        match self.press(Press::Toggle).await.1 {
            Microphone::Idle {
                last: Some(Last::Failed { failure }),
            } => Err(failure),
            Microphone::Idle {
                last: Some(Last::Recorded { id }),
            } => Ok(Toggled {
                recording: false,
                id: Some(id),
            }),
            microphone => Ok(Toggled {
                recording: matches!(microphone, Microphone::Listening { .. }),
                id: None,
            }),
        }
    }

    /// Stop the recording under way and delete what it recorded. Answers
    /// whether there was one.
    pub async fn cancel(&self) -> Result<Cancelled, NotRecorded> {
        match self.press(Press::Cancel).await {
            (
                true,
                Microphone::Idle {
                    last: Some(Last::Failed { failure }),
                },
            ) => Err(failure),
            (cancelled, _) => Ok(Cancelled { cancelled }),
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

    fn resume_media(&self, paused: Vec<String>) {
        if !paused.is_empty() {
            tauri::async_runtime::spawn(media::resume_playback(paused));
        }
    }

    fn open(&self, id: &str, device: Option<&str>, signals: Signals) -> Result<(), RecorderError> {
        tauri_plugin_epicenter_recorder::record(&self.app, &self.data, id, device, signals)
    }

    fn close(&self) -> Result<StoppedRecording, RecorderError> {
        tauri_plugin_epicenter_recorder::finish(&self.app)
    }

    // The main window's page plays it (`sounds.ts`), through an output it
    // closes when the note ends.
    fn sound(&self, sound: Sound) {
        let _ = self.app.emit_to(crate::WINDOW, MICROPHONE_SOUND, sound);
    }

    fn say(&self, microphone: &Microphone) {
        let _ = self.app.emit(MICROPHONE, microphone);
    }
}

/// Start the microphone for the app, idle, handing what it records to `worker`.
pub fn start<R: Runtime>(app: &AppHandle<R>, worker: Worker) -> Result<Engine, String> {
    let hands = Arc::new(Desktop {
        app: app.clone(),
        data: files::data_dir(app)?,
    });
    Ok(Engine::start(hands, worker))
}

/// The microphone now. Every change after is the event `microphone`.
#[tauri::command]
#[specta::specta]
pub fn microphone_read(engine: State<'_, Engine>) -> Microphone {
    engine.read()
}

/// Start a recording, or stop the one under way and hand it to the worker.
/// Answers once the microphone records, or with the id of the recording
/// handed over. An error is a press that left no recording with a note.
#[tauri::command]
#[specta::specta]
pub async fn microphone_toggle(engine: State<'_, Engine>) -> Result<Toggled, NotRecorded> {
    engine.toggle().await
}

/// Stop the recording under way and delete what it recorded. Answers
/// whether there was one.
#[tauri::command]
#[specta::specta]
pub async fn microphone_cancel(engine: State<'_, Engine>) -> Result<Cancelled, NotRecorded> {
    engine.cancel().await
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use tauri_plugin_epicenter_recorder::EndedReason;

    use super::*;
    use crate::recordings::Recording;
    use crate::worker::{Folder, Job, Work};

    /// A step of the fake recorder that waits to be let through.
    #[derive(Default)]
    struct Gate(Mutex<Option<std::sync::mpsc::Receiver<()>>>);

    impl Gate {
        /// Hold the next pass until the returned sender is sent to or dropped.
        fn shut(&self) -> std::sync::mpsc::Sender<()> {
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
    struct Fake {
        recordings: PathBuf,
        settings: Mutex<Result<Settings, String>>,
        /// Why the microphone will not open, when it will not.
        refuses: Mutex<Option<RecorderError>>,
        /// Why the file cannot be finished, when it cannot.
        unfinished: Mutex<Option<RecorderError>>,
        opening: Gate,
        closing: Gate,
        /// The recording under way: its id, and where its signals go.
        held: Mutex<Option<(String, Signals)>>,
        log: Mutex<Vec<String>>,
        said: Mutex<Vec<Microphone>>,
    }

    impl Fake {
        fn note(&self, entry: impl Into<String>) {
            self.log.lock().unwrap().push(entry.into());
        }

        fn log(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }

        /// Send what the recorder would about the recording under way.
        fn signal(&self, signal: RecordingSignal) {
            let signals = self.held.lock().unwrap().as_ref().unwrap().1.clone();
            signals(signal);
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

        fn resume_media(&self, paused: Vec<String>) {
            if !paused.is_empty() {
                self.note(format!("resume {}", paused.join(" ")));
            }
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
            let (id, _) = self
                .held
                .lock()
                .unwrap()
                .take()
                .expect("a recording is open");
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
    struct World {
        dir: tempfile::TempDir,
        hands: Arc<Fake>,
        folder: Arc<Folder>,
        engine: Engine,
        handed: mpsc::UnboundedReceiver<Work>,
    }

    fn world() -> World {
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
        let folder = Arc::new(Folder::new(dir.path().to_path_buf(), Box::new(|_| {})));
        let (work, handed) = mpsc::unbounded_channel();
        let engine = Engine::start(
            hands.clone(),
            Worker {
                folder: folder.clone(),
                work,
            },
        );
        World {
            dir,
            hands,
            folder,
            engine,
            handed,
        }
    }

    fn wait<T>(what: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(5), what)
                .await
                .expect("the microphone answers in time")
        })
    }

    impl World {
        fn with(self, change: impl FnOnce(&mut Settings)) -> Self {
            change(self.hands.settings.lock().unwrap().as_mut().unwrap());
            self
        }

        fn toggle(&self) -> Result<Toggled, NotRecorded> {
            wait(self.engine.toggle())
        }

        fn cancel(&self) -> Result<Cancelled, NotRecorded> {
            wait(self.engine.cancel())
        }

        /// Press, and answer whether it changed anything, without waiting
        /// for the microphone to settle.
        fn changes(&self, press: Press) -> bool {
            let (changed, acted) = oneshot::channel();
            let _ = self.engine.inputs.send(Input::Press(press, Some(changed)));
            wait(acted).unwrap()
        }

        /// Wait until the microphone is as `wanted` says, and answer it.
        fn until(&self, wanted: impl Fn(&Microphone) -> bool) -> Microphone {
            let mut state = self.engine.state.clone();
            wait(async { state.wait_for(wanted).await.unwrap().clone() })
        }

        fn until_idle(&self) -> Option<Last> {
            match self.until(|microphone| matches!(microphone, Microphone::Idle { .. })) {
                Microphone::Idle { last } => last,
                _ => unreachable!(),
            }
        }

        fn until_listening(&self) {
            self.until(|microphone| matches!(microphone, Microphone::Listening { .. }));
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
                Ok(Work::Recording { job, .. }) => Some(job),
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

    fn recording() -> Result<Toggled, NotRecorded> {
        Ok(Toggled {
            recording: true,
            id: None,
        })
    }

    #[test]
    fn a_press_records_and_the_next_hands_the_recording_to_the_worker() {
        let mut world = world().with(|settings| {
            settings.microphone = Some("usb".to_string());
            settings.output_sounds = true;
            settings.output_pause_media = true;
            settings.output_paste = true;
        });
        assert_eq!(world.engine.read(), Microphone::Idle { last: None });
        assert_eq!(world.toggle(), recording());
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
        assert!(crate::recordings::recorded_at(&id).is_some(), "{id}");
        assert_eq!(
            world.engine.read(),
            Microphone::Idle {
                last: Some(Last::Recorded { id: id.clone() })
            }
        );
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
        assert_eq!(
            world.hands.said.lock().unwrap().len(),
            4,
            "opening, listening, closing, idle"
        );
    }

    #[test]
    fn a_press_while_it_opens_changes_nothing_and_answers_what_the_opening_came_to() {
        let world = world();
        let open = world.hands.opening.shut();
        let first = {
            let engine = world.engine.clone();
            std::thread::spawn(move || wait(engine.toggle()))
        };
        world.until(|microphone| *microphone == Microphone::Opening);
        let second = {
            let engine = world.engine.clone();
            std::thread::spawn(move || wait(engine.toggle()))
        };
        assert!(!world.changes(Press::Cancel));
        // Give the second toggle time to be taken while it still opens.
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(world.engine.read(), Microphone::Opening);
        drop(open);
        assert_eq!(first.join().unwrap(), recording());
        assert_eq!(second.join().unwrap(), recording());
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
        let first = {
            let engine = world.engine.clone();
            std::thread::spawn(move || wait(engine.toggle()))
        };
        world.until(|microphone| *microphone == Microphone::Closing);
        let second = {
            let engine = world.engine.clone();
            std::thread::spawn(move || wait(engine.toggle()))
        };
        assert!(!world.changes(Press::Cancel));
        std::thread::sleep(Duration::from_millis(50));
        drop(close);
        let stopped = first.join().unwrap().unwrap();
        assert!(stopped.id.is_some());
        assert_eq!(second.join().unwrap().unwrap(), stopped);
        assert!(world.job().is_some());
        assert!(world.job().is_none(), "handed over once");
        assert_eq!(world.hands.log(), ["open default", "close"]);
    }

    #[test]
    fn a_hold_let_go_while_it_opens_records_nothing() {
        let mut world = world().with(|settings| {
            settings.output_sounds = true;
            settings.output_pause_media = true;
        });
        let open = world.hands.opening.shut();
        world.engine.key("hold", true);
        world.until(|microphone| *microphone == Microphone::Opening);
        world.engine.key("hold", false);
        drop(open);
        world.until(|microphone| *microphone == Microphone::Closing);
        assert_eq!(world.until_idle(), None);
        assert!(world.files().is_empty(), "{:?}", world.files());
        assert!(world.job().is_none());
        // No sound either way, and the music plays again.
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "close", "resume music"]
        );
    }

    #[test]
    fn a_hold_records_while_the_keys_are_down_and_a_tap_is_thrown_away() {
        let mut world = world().with(|settings| settings.output_sounds = true);
        world.engine.key("hold", true);
        world.until_listening();
        // Key repeat, and the other shortcut's release, change nothing.
        world.engine.key("hold", true);
        world.engine.key("toggle", false);
        world.engine.key("hold", false);
        assert_eq!(world.until_idle(), None, "let go within the tap");
        assert!(world.files().is_empty());
        assert!(world.job().is_none());
        assert_eq!(world.hands.log(), ["open default", "sound Start", "close"]);

        world.engine.key("hold", true);
        world.until_listening();
        std::thread::sleep(TAP + Duration::from_millis(50));
        world.engine.key("hold", false);
        let Some(Last::Recorded { id }) = world.until_idle() else {
            panic!("a hold longer than a tap is kept");
        };
        assert_eq!(world.job().unwrap().id, id);
        assert_eq!(world.files(), [format!("{id}.md"), format!("{id}.webm")]);
    }

    #[test]
    fn a_toggle_recording_ignores_the_hold_keys_coming_up() {
        let world = world();
        world.toggle().unwrap();
        world.engine.key("hold", true);
        world.engine.key("hold", false);
        std::thread::sleep(Duration::from_millis(50));
        assert!(matches!(world.engine.read(), Microphone::Listening { .. }));
    }

    #[test]
    fn cancel_deletes_what_was_recorded_and_hands_nothing_over() {
        let mut world = world().with(|settings| {
            settings.output_sounds = true;
            settings.output_pause_media = true;
        });
        assert_eq!(world.cancel(), Ok(Cancelled { cancelled: false }));
        world.toggle().unwrap();
        assert_eq!(
            world.files().len(),
            1,
            "the audio is there while it records"
        );
        assert_eq!(world.cancel(), Ok(Cancelled { cancelled: true }));
        assert_eq!(world.engine.read(), Microphone::Idle { last: None });
        assert!(world.files().is_empty());
        assert!(world.job().is_none());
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
        world.engine.key("cancel", true);
        world.until(|microphone| *microphone == Microphone::Closing);
        assert_eq!(world.until_idle(), None);
        assert!(world.files().is_empty());
    }

    #[test]
    fn a_microphone_lost_while_recording_keeps_what_it_captured_and_says_why() {
        for (reason, ended) in [
            (
                EndedReason::DeviceDisconnected,
                Ended::MicrophoneDisconnected,
            ),
            (EndedReason::PermissionRevoked, Ended::MicrophoneAccessOff),
            (EndedReason::StreamFailed, Ended::MicrophoneStopped),
            (EndedReason::StorageFailed, Ended::DiskFull),
        ] {
            let mut world = world().with(|settings| settings.output_pause_media = true);
            world.toggle().unwrap();
            world.hands.signal(RecordingSignal::Ended { reason });
            // cpal may say it more than once.
            world.hands.signal(RecordingSignal::Ended { reason });
            world.until(|microphone| *microphone == Microphone::Closing);
            let Some(Last::Recorded { id }) = world.until_idle() else {
                panic!("{reason:?}: the recording is handed over");
            };
            assert_eq!(world.job().unwrap().ended, Some(ended));
            assert!(world.job().is_none());
            assert!(world.note(&id).is_some());
            assert_eq!(
                world.hands.log(),
                ["pause media", "open default", "close", "resume music"]
            );
        }
    }

    /// The recorder can end a recording before the microphone's task has
    /// taken the news that it opened.
    #[test]
    fn a_microphone_lost_as_it_opens_is_still_kept_with_why() {
        let mut world = world();
        let open = world.hands.opening.shut();
        world.engine.key("toggle", true);
        world.until(|microphone| *microphone == Microphone::Opening);
        while world.hands.held.lock().unwrap().is_none() {
            std::thread::sleep(Duration::from_millis(5));
        }
        // The signal is queued ahead of `Opened`.
        world.hands.signal(RecordingSignal::Ended {
            reason: EndedReason::DeviceDisconnected,
        });
        drop(open);
        world.until(|microphone| *microphone == Microphone::Closing);
        assert!(matches!(world.until_idle(), Some(Last::Recorded { .. })));
        assert_eq!(
            world.job().unwrap().ended,
            Some(Ended::MicrophoneDisconnected)
        );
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
        let locked = std::fs::Permissions::from_mode(0o555);
        std::fs::set_permissions(world.dir.path(), locked).unwrap();
        world.hands.signal(RecordingSignal::Ended {
            reason: EndedReason::StorageFailed,
        });
        world.until(|microphone| *microphone == Microphone::Closing);
        let last = world.until_idle();
        std::fs::set_permissions(world.dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let Some(Last::Failed { failure }) = last else {
            panic!("the note could not be written: {last:?}");
        };
        assert_eq!(failure.name, NotRecordedName::NotSaved);
        assert_eq!(failure.ended, Some(Ended::DiskFull));
        assert!(world.job().is_none());
        assert_eq!(world.files(), audio, "the audio is kept, with no note");
        // It is a recording in the list now, with no note, to transcribe later.
        assert_eq!(world.folder.list().unwrap().len(), 1);
        // The next press is the failure a toggle answers, then starts anew.
        assert_eq!(world.toggle(), recording());
    }

    #[test]
    fn a_microphone_that_will_not_open_is_the_press_s_failure_and_the_next_press_tries_again() {
        let mut world = world().with(|settings| settings.output_pause_media = true);
        let refusals = [
            (
                RecorderError::PermissionDenied {
                    message: "Microphone access is off".to_string(),
                },
                NotRecordedName::NotStarted,
            ),
            (
                RecorderError::InputUnavailable {
                    message: "usb is not connected".to_string(),
                },
                NotRecordedName::NoMicrophone,
            ),
            (
                RecorderError::NoInputDevice {
                    message: "No microphone was found".to_string(),
                },
                NotRecordedName::NoMicrophone,
            ),
        ];
        for (refusal, name) in refusals {
            let message = refusal.to_string();
            *world.hands.refuses.lock().unwrap() = Some(refusal);
            let failure = world.toggle().unwrap_err();
            assert_eq!(
                failure,
                NotRecorded {
                    name,
                    message,
                    ended: None
                }
            );
            assert_eq!(
                world.engine.read(),
                Microphone::Idle {
                    last: Some(Last::Failed { failure })
                }
            );
            assert!(world.files().is_empty());
            assert!(world.job().is_none());
        }
        // No sound, and what was paused plays again each time.
        assert_eq!(world.hands.log(), ["pause media", "resume music"].repeat(3));
        assert_eq!(world.toggle(), recording());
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
    fn levels_reach_the_state_and_a_few_seconds_of_silence_is_pointed_out() {
        let world = world();
        world.toggle().unwrap();
        world.hands.signal(RecordingSignal::Level { level: 0.25 });
        let heard = world.until(
            |microphone| matches!(microphone, Microphone::Listening { level, .. } if *level == 0.25),
        );
        assert!(matches!(heard, Microphone::Listening { silent: false, .. }));
        std::thread::sleep(QUIET + Duration::from_millis(50));
        world.hands.signal(RecordingSignal::Level { level: 0.0 });
        world.until(|microphone| matches!(microphone, Microphone::Listening { silent: true, .. }));
        world.hands.signal(RecordingSignal::Level { level: 0.25 });
        world.until(|microphone| matches!(microphone, Microphone::Listening { silent: false, .. }));
        // A level for a recording that is over changes nothing.
        let stale = world.hands.held.lock().unwrap().as_ref().unwrap().1.clone();
        world.toggle().unwrap();
        stale(RecordingSignal::Level { level: 0.5 });
        std::thread::sleep(Duration::from_millis(50));
        assert!(matches!(world.engine.read(), Microphone::Idle { .. }));
    }
}
