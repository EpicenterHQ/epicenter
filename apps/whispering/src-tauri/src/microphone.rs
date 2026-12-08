//! The microphone: one state, in memory, that only this module changes. A
//! press (a global shortcut, the window, the pill or the `whispering`
//! command) opens the microphone and records `working/<id>.recording.webm`;
//! the next closes it and hands the recording to the worker
//! (`Worker::hand_over`, which renames it `working/<id>.webm`), which does
//! everything after.
//!
//! One task owns the state and takes one `Input` at a time from one
//! channel, which the shortcuts, the commands, the recorder's signals and
//! its own slow steps all send to. Opening (the system's permission prompt,
//! the device) and closing (finishing the file, handing it over) run
//! elsewhere and post back, so the task never waits, and a press while the
//! microphone opens or closes is seen at once and leaves it alone. A
//! recording cancelled while it opens, or whose device has not opened within
//! `OPENING`, is over at once; what the device answers after that is told
//! apart by its recording's id, and an open device is closed.
//!
//! The settings are read once, as a recording starts: which microphone,
//! whether media pauses and sounds play, and everything the worker does
//! with it after. The shortcuts are told at every change whether a cancel
//! would throw something away, which is when they hold Escape
//! (`shortcuts.rs`).
//!
//! Every change is the event `microphone`, to every window; a window that
//! missed some reads the state with `microphone_read`. What a press came to
//! is answered to whoever pressed (`Engine::press`: a window, or the
//! `whispering` command through `outside.rs`). The windows read it too: a
//! recording handed over is the worker's to say, and a press that left none
//! is why the microphone is idle (`Microphone::Idle`), until the next press.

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
use crate::worker::{now_ms, Ended, Worker};
use crate::{files, media, recordings, sounds};

/// The event every change of the microphone sends to every window, with
/// `Microphone`.
pub const MICROPHONE: &str = "microphone";

/// How long a recording may send only silence before the screens say so.
/// A test does not wait three seconds for it.
const QUIET: Duration = Duration::from_millis(if cfg!(test) { 60 } else { 3000 });

/// A level above this is sound. A microphone that sends nothing louder (a
/// muted one, or one that sends digital silence, about -91 dB) is worth
/// pointing out. The page's own meter uses it too.
pub const HEARD: f64 = 0.0005;

/// How long a device may take to open once microphone access is allowed.
/// One that has not answered by then (a Bluetooth microphone that never
/// connects, a driver that hangs) is given up on, so the microphone is
/// idle and the next press is answered at once: refused while the device
/// still has not answered, and recording again once it has. A device that
/// never answers is refused until Whispering is restarted. Within the
/// limit a device is only slow: a recording started then waits for it.
const OPENING: Duration = Duration::from_secs(10);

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
    Idle {
        /// Why the last press left no recording handed over, when it did.
        /// No note can say it, so this does, until the next recording opens.
        failure: Option<NotRecorded>,
    },
    /// Asking for access and opening the device. Only a cancel or a stop
    /// changes anything here: it gives up on the recording.
    Opening,
    /// Recording.
    Listening {
        /// When the microphone opened, in milliseconds since 1970. It is
        /// typed as a whole number for the page, as is `level`: specta
        /// writes a float as `number | null`, for a NaN these never are.
        #[specta(type = u32)]
        started_at: f64,
        /// The latest level, from 0 to 1, about twenty times a second.
        #[specta(type = u32)]
        level: f32,
        /// Whether only silence has arrived for the last few seconds.
        silent: bool,
    },
    /// Finishing the file and handing it over. A press here changes nothing.
    Closing,
}

/// A failure no note says: a press that left no recording handed over.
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
    /// No microphone is connected, or the one in use would not work:
    /// another can be chosen in the settings.
    NoMicrophone,
    /// The microphone did not open.
    NotStarted,
    /// The recording could not be handed over to the worker. Its audio is
    /// kept, and handed over at the next launch.
    NotSaved,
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

/// What a press is answered: an error is one that left no recording handed over.
type Answer = Result<Pressed, NotRecorded>;

/// A failure of the recorder's that has no name of its own.
fn failed(message: impl ToString) -> RecorderError {
    RecorderError::Failed {
        message: message.to_string(),
    }
}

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
    /// Ask for microphone access. It blocks while a person not yet asked
    /// answers the system's prompt, however long they take.
    fn allow(&self) -> Result<(), RecorderError>;
    /// Done once a device has had as long to open as it gets (`OPENING`).
    /// The future borrows nothing, so it can outlive the call.
    fn opening_limit(&self) -> impl Future<Output = ()> + Send + use<Self>;
    /// Open `device` when it is connected or else the system default, and
    /// record `working/<id>.recording.webm`. Its level and an ending nobody asked
    /// for arrive on `signals`. It blocks until it records or is refused,
    /// which a device may never let it do; while one open has not
    /// answered, another is refused at once.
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
    /// Media was paused for the recording `id`, which was opening.
    Paused(String, Vec<String>),
    /// The person was asked for access for the recording `id`, and allowed
    /// it or did not.
    Allowed(String, Result<(), RecorderError>),
    /// The device answered for the recording `id`. The id is kept: a
    /// device may answer after its recording was given up on, when the next
    /// may already be opening.
    Opened(String, Result<(), RecorderError>),
    /// The device of the recording `id` has had as long to open as one gets.
    Overdue(String),
    /// The device that opened late for the recording `id` is closed.
    Released(String),
    /// The recorder said something about the recording `id`. The id is
    /// kept: the recorder may say a recording ended a moment after that
    /// recording was stopped, when the next may already be under way.
    Signal(String, RecordingSignal),
    /// The recorder stopped and finished the file, or could not.
    Stopped(Result<StoppedRecording, RecorderError>),
    /// The closing finished: why it was not handed over, if it was not.
    Closed(Option<NotRecorded>),
    /// The app is quitting: play again what was paused, and say when done.
    Quit(oneshot::Sender<()>),
}

/// The recording under way, from the press that started it.
struct UnderWay {
    id: String,
    /// The settings read as it started, or why they could not be read.
    /// The worker is handed these, and transcribes nothing on an error.
    settings: Result<Settings, String>,
    /// Whether the settings ask for the start and stop sounds.
    sounds: bool,
    /// What media pause paused, to play again after.
    paused: Vec<String>,
    /// When the microphone last sent sound.
    heard_at: Instant,
    /// Why the recorder ended it, if it did. Read when it is handed over,
    /// so an ending that lands while it closes still reaches the note.
    ended: Option<Ended>,
    /// Whether it is kept as it closes.
    keep: bool,
    /// Allowed the microphone, and waiting for an earlier recording's
    /// device to answer before it opens its own.
    waiting: bool,
}

struct Machine<H: Hands> {
    hands: Arc<H>,
    worker: Worker,
    shortcuts: Shortcuts,
    inputs: mpsc::UnboundedSender<Input>,
    state: watch::Sender<Microphone>,
    /// The recording from its press until its closing finishes.
    under_way: Option<UnderWay>,
    /// The presses to answer once the microphone settles.
    waiting: Vec<oneshot::Sender<Answer>>,
    /// The recording whose device was asked to open and has not answered
    /// or been closed yet, and whether its limit has passed. Until it has,
    /// the device is only slow, and the next recording waits for it.
    unanswered: Option<(String, bool)>,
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
    /// that waited for it what it came to.
    fn settle(&mut self, microphone: Microphone, came: Answer) {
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
                    (Press::Start | Press::Toggle, Microphone::Idle { .. }) => {
                        self.open();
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
                        self.unopened(Ok(NOTHING));
                        Some(NOTHING)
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
                    (Press::Stop | Press::Cancel, Microphone::Idle { .. }) => Some(NOTHING),
                    (Press::Start, Microphone::Listening { .. }) => Some(Pressed {
                        recording: true,
                        id: self.under_way.as_ref().map(|under_way| under_way.id.clone()),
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
            (Input::Paused(id, paused), _) => match self.under_way.as_mut() {
                Some(under_way) if under_way.id == id => under_way.paused = paused,
                // Its recording was given up on before the media had paused.
                _ => self.resume(paused),
            },
            (Input::Allowed(id, allowed), state) => {
                if self.opening(&id, &state) {
                    match allowed {
                        Ok(()) => self.open_device(),
                        Err(refused) => self.opened(Err(refused)),
                    }
                }
            }
            (Input::Opened(id, opened), state) => {
                if self.opening(&id, &state) {
                    self.unanswered = None;
                    self.opened(opened);
                } else if opened.is_ok() {
                    self.release(id);
                } else {
                    self.answered(&id);
                }
            }
            (Input::Released(id), _) => self.answered(&id),
            (Input::Overdue(id), state) => {
                match &mut self.unanswered {
                    Some((unanswered, overdue)) if *unanswered == id => *overdue = true,
                    _ => return,
                }
                if self.opening(&id, &state) {
                    self.unopened(Err(NotRecorded {
                        name: NotRecordedName::NotStarted,
                        message: "The microphone did not start. Try again.".to_string(),
                        ended: None,
                    }));
                } else {
                    // A recording that waited for it asks the recorder, which
                    // refuses in its own words: it is still not answering.
                    self.open_waiting();
                }
            }
            (Input::Signal(id, signal), state) => self.signal(&id, signal, state),
            (Input::Stopped(stopped), Microphone::Closing) => self.stopped(stopped),
            (Input::Closed(failure), Microphone::Closing) => {
                let Some(under_way) = self.under_way.take() else {
                    return;
                };
                self.resume(under_way.paused);
                if under_way.keep && under_way.sounds {
                    self.hands.sound(Sound::Stop);
                }
                let came = match failure {
                    Some(failure) => Err(failure),
                    None => Ok(Pressed {
                        recording: false,
                        id: under_way.keep.then_some(under_way.id),
                    }),
                };
                self.idle(came);
            }
            (Input::Quit(done), _) => {
                // The recorder finishes the file itself as the app exits.
                let paused = self
                    .under_way
                    .as_mut()
                    .map(|under_way| std::mem::take(&mut under_way.paused))
                    .unwrap_or_default();
                let resuming = self.hands.resume_media(paused);
                tauri::async_runtime::spawn(async move {
                    resuming.await;
                    let _ = done.send(());
                });
            }
            // A step's answer for a state already left.
            (Input::Stopped(_) | Input::Closed(_), _) => {}
        }
    }

    /// Whether the recording `id` is the one opening now. A step of a
    /// recording that was cancelled, or given up on at the limit, answers
    /// after it.
    fn opening(&self, id: &str, state: &Microphone) -> bool {
        *state == Microphone::Opening && self.under_way.as_ref().is_some_and(|under_way| under_way.id == id)
    }

    /// Start a recording: read the settings, then pause media when they
    /// ask and ask for microphone access, both off this task.
    fn open(&mut self) {
        let id = recordings::time_id(now_ms());
        let settings = self.hands.settings();
        // The file that cannot be read records from the default microphone.
        let using = settings.clone().unwrap_or_default();
        self.under_way = Some(UnderWay {
            id: id.clone(),
            settings,
            sounds: using.output_sounds,
            paused: Vec::new(),
            heard_at: Instant::now(),
            ended: None,
            keep: false,
            waiting: false,
        });
        self.set(Microphone::Opening);
        let (hands, inputs) = (self.hands.clone(), self.inputs.clone());
        tauri::async_runtime::spawn(async move {
            // Before the microphone opens and before any sound of ours, and
            // told at once: opening may wait on a person, or never answer.
            if using.output_pause_media {
                let _ = inputs.send(Input::Paused(id.clone(), hands.pause_media().await));
            }
            let allowed = tauri::async_runtime::spawn_blocking(move || hands.allow())
                .await
                .unwrap_or_else(|error| Err(failed(error)));
            let _ = inputs.send(Input::Allowed(id, allowed));
        });
    }

    /// Access is allowed: open the device, off this task, and give it
    /// only so long. A person reading the system's prompt took as long as
    /// they took; only the device is timed, from here.
    ///
    /// While an earlier recording's device has not answered and is within
    /// its limit (a press, a cancel and a press again, faster than a device
    /// opens), this recording waits for it and opens after.
    fn open_device(&mut self) {
        let Some(under_way) = self.under_way.as_mut() else {
            return;
        };
        if matches!(self.unanswered, Some((_, false))) {
            under_way.waiting = true;
            return;
        }
        self.unanswered = Some((under_way.id.clone(), false));
        let (id, hands, inputs) = (under_way.id.clone(), self.hands.clone(), self.inputs.clone());
        let device = under_way
            .settings
            .as_ref()
            .ok()
            .and_then(|settings| settings.microphone.clone());
        let limit = hands.opening_limit();
        let overdue = (inputs.clone(), id.clone());
        tauri::async_runtime::spawn(async move {
            limit.await;
            let _ = overdue.0.send(Input::Overdue(overdue.1));
        });
        let signals: Signals = {
            let (inputs, id) = (inputs.clone(), id.clone());
            Arc::new(move |signal| {
                let _ = inputs.send(Input::Signal(id.clone(), signal));
            })
        };
        let opening = id.clone();
        self.off_task(
            move || hands.open(&opening, device.as_deref(), signals),
            move |opened| {
                Input::Opened(
                    id,
                    opened.unwrap_or_else(|message| Err(failed(message))),
                )
            },
        );
    }

    fn opened(&mut self, opened: Result<(), RecorderError>) {
        if let Err(error) = opened {
            let name = match error {
                RecorderError::NoInputDevice { .. } => NotRecordedName::NoMicrophone,
                _ => NotRecordedName::NotStarted,
            };
            return self.unopened(Err(NotRecorded {
                name,
                message: error.to_string(),
                ended: None,
            }));
        }
        let Some(under_way) = self.under_way.as_mut() else {
            return;
        };
        // Timed from here, when the microphone is open: the clock and the
        // silence count what could be recorded.
        under_way.heard_at = Instant::now();
        let (sounds, ended) = (under_way.sounds, under_way.ended.is_some());
        let id = Some(under_way.id.clone());
        self.settle(
            Microphone::Listening {
                started_at: now_ms() as f64,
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

    /// The recording that was opening is over before it began: it was
    /// cancelled, its microphone would not open, or its device did not
    /// answer within the limit. Play the media again, delete whatever the
    /// recorder left of it, and be idle now, answering every press that
    /// waited `came`. Nothing waits for the device, which may never
    /// answer; when it does, `release` closes it.
    fn unopened(&mut self, came: Answer) {
        let Some(under_way) = self.under_way.take() else {
            return;
        };
        self.resume(under_way.paused);
        let folder = self.worker.folder.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(message) = folder.discard(&under_way.id) {
                log::warn!("{message}");
            }
        });
        self.idle(came);
    }

    /// The recording is over and the microphone idle. A failure is why: no note
    /// will say it, so the state does.
    fn idle(&mut self, came: Answer) {
        let failure = came.as_ref().err().cloned();
        self.settle(Microphone::Idle { failure }, came);
    }

    /// A device opened for a recording that was already over: it is
    /// recording for nobody. Close it and delete what it recorded, and say
    /// nothing. The recorder holds one recording at a time and refuses a
    /// second while the first opens, so no later recording can have opened
    /// in the meantime, and the close is this one's.
    fn release(&self, id: String) {
        let (hands, folder, closed) = (self.hands.clone(), self.worker.folder.clone(), id.clone());
        self.off_task(
            move || {
                if let Err(error) = hands.close() {
                    log::warn!("A microphone that opened late was not closed: {error}");
                }
                if let Err(message) = folder.discard(&id) {
                    log::warn!("{message}");
                }
            },
            |_| Input::Released(closed),
        );
    }

    /// The device of the recording `id`, one already over, has answered
    /// and holds nothing now: a recording that waited for it opens.
    fn answered(&mut self, id: &str) {
        self.unanswered.take_if(|(unanswered, _)| unanswered == id);
        self.open_waiting();
    }

    /// Open the device of the recording that waited for an earlier one's.
    fn open_waiting(&mut self) {
        if self.under_way.as_mut().is_some_and(|under_way| std::mem::take(&mut under_way.waiting)) {
            self.open_device();
        }
    }

    fn signal(&mut self, id: &str, signal: RecordingSignal, state: Microphone) {
        // A recording that is over has nothing to say about this one.
        let Some(under_way) = self.under_way.as_mut().filter(|under_way| under_way.id == id) else {
            return;
        };
        match (signal, state) {
            (
                RecordingSignal::Level { level },
                Microphone::Listening { started_at, .. },
            ) => {
                let now = Instant::now();
                if f64::from(level) > HEARD {
                    under_way.heard_at = now;
                }
                let silent = now.duration_since(under_way.heard_at) > QUIET;
                self.set(Microphone::Listening {
                    started_at,
                    level,
                    silent,
                });
            }
            // Whenever it lands, while it opens, listens or closes, it is
            // handed over after, and the note says it.
            (RecordingSignal::Ended { reason }, state) => {
                under_way.ended.get_or_insert(reason.into());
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
        let Some(under_way) = self.under_way.as_mut() else {
            return;
        };
        under_way.keep = keep;
        self.set(Microphone::Closing);
        let hands = self.hands.clone();
        self.off_task(
            move || hands.close(),
            |stopped| {
                Input::Stopped(
                    stopped.unwrap_or_else(|message| Err(failed(message))),
                )
            },
        );
    }

    /// The recorder has stopped. Kept, the recording is handed to the
    /// worker, by renaming its audio; thrown away, its audio is deleted.
    /// Either is disk work, off this task.
    fn stopped(&mut self, stopped: Result<StoppedRecording, RecorderError>) {
        let Some(under_way) = self.under_way.as_ref() else {
            return;
        };
        let (id, worker) = (under_way.id.clone(), self.worker.clone());
        if let Err(error) = &stopped {
            log::warn!("Recording {id} could not be finished: {error}");
        }
        if !under_way.keep {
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
        let (ended, settings) = (under_way.ended, under_way.settings.clone());
        self.off_task(
            move || worker.hand_over(&id, duration_ms, ended, settings),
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
        let (state, read) = watch::channel(Microphone::Idle { failure: None });
        let mut machine = Machine {
            hands,
            worker,
            shortcuts,
            inputs: inputs.clone(),
            state,
            under_way: None,
            waiting: Vec::new(),
            unanswered: None,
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

    /// A global shortcut's keys went down (`shortcuts.rs`). It only sends:
    /// the shortcut's callback runs on the main thread.
    pub fn key(&self, name: ShortcutName) {
        let press = match name {
            ShortcutName::Toggle => Press::Toggle,
            ShortcutName::Cancel => Press::Cancel,
        };
        let _ = self.inputs.send(Input::Press(press, None));
    }

    /// Press, and answer what it came to once the microphone is listening
    /// or idle: open and recording, or the recording handed to the worker. The answer is the microphone's own for that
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
    /// itself, and the next launch hands it over.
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

    fn allow(&self) -> Result<(), RecorderError> {
        tauri_plugin_epicenter_recorder::allow(&self.app)
    }

    fn opening_limit(&self) -> impl Future<Output = ()> + Send + use<R> {
        tokio::time::sleep(OPENING)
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

/// Where System Settings lists the apps allowed the microphone.
#[cfg(target_os = "macos")]
const ACCESS_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";

/// Open the place a person allows the microphone once it was refused:
/// macOS asks only once, so after a no the switch in System Settings is
/// the one way back. Elsewhere there is nothing to open.
#[tauri::command]
#[specta::specta]
pub fn microphone_allow<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_url(ACCESS_SETTINGS, None::<&str>)
            .map_err(|error| format!("System Settings could not be opened: {error}"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

/// Press the microphone (`Engine::press`): start, stop, toggle or cancel.
/// Answers once it is listening or idle, with the recording's id. An error
/// is a press that left no recording handed over.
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
    use crate::shortcuts::tests::Keyboard;
    use crate::worker::{Folder, Job, Work};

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
        /// `working/`, where the recorder writes.
        working: PathBuf,
        pub(crate) settings: Mutex<Result<Settings, String>>,
        /// Why the microphone will not open, when it will not.
        pub(crate) refuses: Mutex<Option<RecorderError>>,
        /// Why the file cannot be finished, when it cannot.
        unfinished: Mutex<Option<RecorderError>>,
        /// The system's prompt for access, while a person reads it.
        asking: Gate,
        /// Why access is not allowed, when it is not.
        denies: Mutex<Option<RecorderError>>,
        /// Whether a device is opening and has not answered: as the
        /// recorder does, it refuses another open until it has.
        unanswered: Mutex<bool>,
        pub(crate) opening: Gate,
        closing: Gate,
        /// Reaches the opening limit of the latest recording that got one.
        limit: Mutex<Option<oneshot::Sender<()>>>,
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

        /// Let the opening limit pass, as ten seconds would. False when no
        /// recording has been given one since the last.
        fn reach_limit(&self) -> bool {
            let limit = self.limit.lock().unwrap().take();
            limit.is_some_and(|reach| reach.send(()).is_ok())
        }

        /// Each time the windows were told the microphone is idle, and
        /// the failure they were told then, if any.
        fn idles(&self) -> Vec<Option<NotRecorded>> {
            let said = self.said.lock().unwrap();
            said.iter()
                .filter_map(|said| match said {
                    Microphone::Idle { failure } => Some(failure.clone()),
                    _ => None,
                })
                .collect()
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

        fn allow(&self) -> Result<(), RecorderError> {
            self.asking.pass();
            self.denies.lock().unwrap().take().map_or(Ok(()), Err)
        }

        fn opening_limit(&self) -> impl Future<Output = ()> + Send + use<> {
            let (reach, reached) = oneshot::channel();
            *self.limit.lock().unwrap() = Some(reach);
            async {
                // A limit no test reaches never passes.
                if reached.await.is_err() {
                    std::future::pending::<()>().await;
                }
            }
        }

        fn open(
            &self,
            id: &str,
            device: Option<&str>,
            signals: Signals,
        ) -> Result<(), RecorderError> {
            if std::mem::replace(&mut *self.unanswered.lock().unwrap(), true) {
                return Err(RecorderError::Busy {
                    message: STILL.to_string(),
                });
            }
            let refusal = self.refuses.lock().unwrap().take();
            if refusal.is_none() {
                self.note(format!("open {}", device.unwrap_or("default")));
                std::fs::create_dir_all(&self.working).unwrap();
                let path = self.working.join(format!("{id}.recording.webm"));
                std::fs::write(path, "audio").unwrap();
                *self.held.lock().unwrap() = Some((id.to_string(), signals));
            }
            // It records from here, and may signal, before this answers.
            self.opening.pass();
            *self.unanswered.lock().unwrap() = false;
            refusal.map_or(Ok(()), Err)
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
        pub(crate) keys: Arc<Keyboard>,
        pub(crate) worker: Worker,
        pub(crate) handed: mpsc::UnboundedReceiver<Work>,
    }

    /// Idle, after a press that left nothing to say.
    pub(crate) const IDLE: Microphone = Microphone::Idle { failure: None };

    pub(crate) fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let hands = Arc::new(Fake {
            working: dir.path().join(crate::files::WORKING),
            settings: Mutex::new(Ok(Settings::default())),
            refuses: Mutex::default(),
            unfinished: Mutex::default(),
            asking: Gate::default(),
            denies: Mutex::default(),
            unanswered: Mutex::default(),
            opening: Gate::default(),
            closing: Gate::default(),
            limit: Mutex::default(),
            held: Mutex::default(),
            log: Mutex::default(),
            said: Mutex::default(),
        });
        let folder = Arc::new(Folder::new(dir.path(), Box::new(|_| {})));
        let (work, handed) = mpsc::unbounded_channel();
        let worker = Worker {
            folder: folder.clone(),
            work,
        };
        // As the app starts: the settings' shortcuts are held before a press.
        let keys = Arc::new(Keyboard::default());
        let shortcuts = Shortcuts::new(keys.clone(), Ok(Settings::default()));
        let engine = Engine::start(hands.clone(), worker.clone(), shortcuts);
        World {
            dir,
            hands,
            folder,
            engine,
            keys,
            worker,
            handed,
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

    /// What the recorder answers an open while an earlier one has not answered.
    const STILL: &str = "The microphone is still not answering";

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

        /// Do `press`, wait until the microphone is next idle, and answer
        /// the failure the windows were told then, if any.
        fn idle_after(&self, press: impl FnOnce()) -> Option<NotRecorded> {
            let idles = self.hands.idles().len();
            press();
            eventually(|| self.hands.idles().len() > idles);
            self.hands.idles().swap_remove(idles)
        }

        /// Every failure the windows were told, in order.
        pub(crate) fn failures(&self) -> Vec<NotRecorded> {
            self.hands.idles().into_iter().flatten().collect()
        }

        /// The files in `recordings/` and `working/`, as `<folder>/<name>`,
        /// sorted.
        pub(crate) fn files(&self) -> Vec<String> {
            let mut names = Vec::new();
            for folder in [crate::files::RECORDINGS, crate::files::WORKING] {
                let Ok(entries) = std::fs::read_dir(self.dir.path().join(folder)) else {
                    continue;
                };
                for entry in entries {
                    let name = entry.unwrap().file_name();
                    names.push(format!("{folder}/{}", name.to_string_lossy()));
                }
            }
            names.sort();
            names
        }

        /// The recording handed to the worker, if one was: the worker was
        /// nudged, and its job rides with it.
        fn job(&mut self) -> Option<Job> {
            match self.handed.try_recv() {
                Ok(Work::Nudge) => self.folder.take_oldest(),
                _ => None,
            }
        }
    }

    /// Whether a press was answered that the microphone records now.
    fn recording(pressed: Answer) -> bool {
        pressed.is_ok_and(|pressed| pressed.recording && pressed.id.is_some())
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
        assert_eq!(world.engine.read(), IDLE);
        let started = world.toggle().unwrap();
        assert!(started.recording);
        assert!(matches!(
            world.engine.read(),
            Microphone::Listening { silent: false, .. }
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
        assert_eq!(world.engine.read(), IDLE);
        assert!(world.failures().is_empty());
        // Handed over before the press answers: renamed, and no note.
        assert_eq!(world.files(), [format!("working/{id}.webm")]);
        let job = world.job().expect("the worker has it");
        assert_eq!((job.id.as_str(), job.duration_ms), (id.as_str(), 4200));
        assert_eq!(job.ended, None);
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

    /// The chosen microphone is a preference the recorder meets when it
    /// can (`resolve_device` in the plugin): the microphone hands it on as
    /// it is saved, and nothing here ever writes the settings, so one that
    /// is unplugged for this recording is still the choice for the next.
    #[test]
    fn a_recording_hands_on_the_preferred_microphone_and_leaves_its_setting_alone() {
        let saved = r#"{"microphone": "coreaudio:unplugged"}"#;
        let settings = tempfile::tempdir().unwrap();
        let file = settings.path().join("settings.json");
        std::fs::write(&file, saved).unwrap();
        let mut world = world();
        *world.hands.settings.lock().unwrap() = Settings::read(settings.path());

        assert!(recording(world.toggle()));
        let id = world.toggle().unwrap().id.unwrap();
        assert_eq!(world.job().unwrap().id, id);
        assert_eq!(world.hands.log(), ["open coreaudio:unplugged", "close"]);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), saved);
    }

    #[test]
    fn start_never_stops_a_recording_and_stop_never_starts_one() {
        let mut world = world();
        assert_eq!(world.press(Press::Stop), Ok(NOTHING));
        assert_eq!(world.engine.read(), IDLE);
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
        eventually(|| world.hands.held.lock().unwrap().is_some());
        // Idle at once, before the device answers.
        assert_eq!(world.press(Press::Stop), Ok(NOTHING));
        assert_eq!(world.engine.read(), IDLE);
        assert_eq!(starting.join().unwrap(), Ok(NOTHING));
        // When it answers, it is closed and what it recorded deleted.
        drop(open);
        eventually(|| world.hands.log() == ["open default", "close"]);
        eventually(|| world.files().is_empty());
        assert!(world.job().is_none());
        assert!(world.failures().is_empty());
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
        // The refusal is the caller's alone: the windows hear no failure.
        assert!(world.failures().is_empty());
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
        world.engine.key(ShortcutName::Toggle);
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
    /// cancel ends the recording there and then, and the music plays again.
    #[test]
    fn cancel_while_it_opens_is_idle_at_once_and_the_device_is_closed_when_it_answers() {
        let mut world = world().with(|settings| {
            settings.output_sounds = true;
            settings.output_pause_media = true;
        });
        let open = world.hands.opening.shut();
        let waiting = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        assert_eq!(world.engine.read(), IDLE);
        assert_eq!(waiting.join().unwrap(), Ok(NOTHING));
        eventually(|| world.hands.log() == ["pause media", "open default", "resume music"]);
        // The device answers at last: what it recorded is thrown away.
        drop(open);
        // No sound either way, and nothing left to play again.
        eventually(|| {
            world.hands.log() == ["pause media", "open default", "resume music", "close"]
        });
        eventually(|| world.files().is_empty());
        assert_eq!(world.engine.read(), IDLE);
        assert!(world.job().is_none());
        assert!(world.failures().is_empty());
    }

    /// The person gave up on the recording: whatever its device says after
    /// that, an error too, is not theirs to read.
    #[test]
    fn a_cancelled_opening_whose_device_then_fails_says_nothing() {
        let world = world();
        *world.hands.refuses.lock().unwrap() = Some(RecorderError::NoInputDevice {
            message: "No microphone was found".to_string(),
        });
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        eventually(|| *world.hands.unanswered.lock().unwrap());
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        assert_eq!(starting.join().unwrap(), Ok(NOTHING));

        drop(open);
        eventually(|| !*world.hands.unanswered.lock().unwrap());
        a_moment();
        assert_eq!(world.engine.read(), IDLE);
        assert!(world.failures().is_empty());
        // Nor does the limit it was given, when that passes.
        assert!(world.hands.reach_limit());
        a_moment();
        assert!(world.failures().is_empty());
        assert!(recording(world.toggle()));
    }

    /// Press, Escape, press again, faster than a device opens: the device
    /// of the cancelled recording is only slow, so the new press waits for
    /// it to answer and be closed, then opens its own. No failure is said.
    #[test]
    fn a_press_right_after_a_cancel_waits_for_the_slow_device_and_then_records() {
        let mut world = world();
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        starting.join().unwrap().unwrap();

        let again = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        a_moment();
        assert_eq!(world.hands.log(), ["open default"], "it waits its turn");

        drop(open);
        let started = again.join().unwrap().unwrap();
        assert!(started.recording);
        assert_eq!(
            world.hands.log(),
            ["open default", "close", "open default"]
        );
        assert!(world.failures().is_empty());
        assert_eq!(world.toggle().unwrap().id, started.id);
        assert_eq!(world.job().map(|job| job.id), started.id);
    }

    /// The press that waited is refused only once the slow device has
    /// outlived its limit, in the recorder's words, and never before.
    #[test]
    fn a_press_waiting_for_a_device_that_outlives_its_limit_is_refused_then() {
        let world = world();
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        starting.join().unwrap().unwrap();

        let again = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        let said = world.idle_after(|| assert!(world.hands.reach_limit()));
        let refused = again.join().unwrap().unwrap_err();
        assert_eq!(
            (refused.name, refused.message.as_str()),
            (NotRecordedName::NotStarted, STILL)
        );
        assert_eq!(said, Some(refused));
        drop(open);
    }

    /// Cancelled while the person reads the system's prompt, the press
    /// opens no device once they allow it.
    #[test]
    fn a_press_cancelled_at_the_permission_prompt_never_opens_the_microphone() {
        let world = world();
        let ask = world.hands.asking.shut();
        let starting = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        assert_eq!(world.press(Press::Cancel), Ok(NOTHING));
        assert_eq!(starting.join().unwrap(), Ok(NOTHING));
        drop(ask);
        a_moment();
        assert!(world.hands.log().is_empty());
        assert!(!world.hands.reach_limit(), "no device was timed");
    }

    /// Access turned off, or refused at the prompt: no device is asked.
    #[test]
    fn a_person_who_does_not_allow_the_microphone_is_told_and_no_device_opens() {
        let world = world().with(|settings| settings.output_pause_media = true);
        *world.hands.denies.lock().unwrap() = Some(RecorderError::PermissionDenied {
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
        // No note will say it, so the microphone does, to every window.
        assert_eq!(
            world.engine.read(),
            Microphone::Idle {
                failure: Some(failure)
            }
        );
        eventually(|| world.hands.log() == ["pause media", "resume music"]);
        assert!(!world.hands.reach_limit(), "no device was timed");
        assert!(recording(world.toggle()));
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
        assert_eq!(world.engine.read(), IDLE);
        assert!(world.files().is_empty());
        assert!(world.job().is_none());
        assert!(world.failures().is_empty());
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
            world.idle_after(|| world.engine.key(ShortcutName::Cancel)),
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
        world.idle_after(|| world.engine.key(ShortcutName::Cancel));
        assert!(!escape(), "let go after a cancel");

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
        world.idle_after(|| world.engine.key(ShortcutName::Cancel));
        assert!(!escape());
        assert_eq!(starting.join().unwrap(), Ok(NOTHING));
        assert_eq!(world.keys.held(), [TOGGLE]);
        drop(open);
    }

    /// A recording reads the settings for itself and not for the shortcuts,
    /// which could hold what a `settings_update` had just replaced.
    #[test]
    fn a_recording_starting_leaves_the_shortcuts_as_the_app_last_set_them() {
        let world = world().with(|settings| {
            settings.shortcut_toggle = "Alt+Space".to_string();
        });
        world.toggle().unwrap();
        assert_eq!(
            world.keys.held(),
            ["CommandOrControl+Shift+Semicolon", "Escape"]
        );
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
        // The recording is handed over: its note says why, not the microphone.
        assert_eq!(lost, None);
        let job = world.job().unwrap();
        assert_eq!(job.ended, Some(Ended::MicrophoneDisconnected));
        assert!(world.job().is_none());
        assert_eq!(world.files(), [format!("working/{}.webm", job.id)]);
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
        world.engine.key(ShortcutName::Toggle);
        eventually(|| world.hands.held.lock().unwrap().is_some());
        // The signal is queued ahead of `Opened`.
        world.hands.signals()(ended(EndedReason::PermissionRevoked));
        let lost = world.idle_after(|| drop(open));
        assert_eq!(lost, None);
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

    /// A full disk ends the recording, and then it cannot be handed over
    /// either: the audio stays under its recording name, for the next
    /// launch to hand over, and the press says both.
    #[cfg(unix)]
    #[test]
    fn a_full_disk_that_refuses_the_hand_over_too_keeps_the_audio_and_says_so() {
        use std::os::unix::fs::PermissionsExt;
        let mut world = world();
        world.toggle().unwrap();
        let audio = world.files();
        let signals = world.hands.signals();
        let working = world.dir.path().join(crate::files::WORKING);
        std::fs::set_permissions(&working, std::fs::Permissions::from_mode(0o555)).unwrap();
        let last = world.idle_after(|| signals(ended(EndedReason::StorageFailed)));
        std::fs::set_permissions(&working, std::fs::Permissions::from_mode(0o755)).unwrap();
        let failure = last.expect("it could not be handed over");
        assert_eq!(failure.name, NotRecordedName::NotSaved);
        assert_eq!(failure.ended, Some(Ended::DiskFull));
        assert!(world.job().is_none());
        assert_eq!(world.files(), audio, "the audio is kept as it was");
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
        // The windows are told once, with the microphone idle again.
        assert_eq!(world.failures(), [failure]);
        assert!(world.job().is_none());
        // No sound, and what was paused plays again.
        eventually(|| world.hands.log() == ["pause media", "resume music"]);
        eventually(|| world.files().is_empty());
        assert!(recording(world.toggle()));
        assert_eq!(world.failures().len(), 1);
    }

    /// A device that never answers must not leave the microphone opening
    /// for good, with every press left alone.
    #[test]
    fn a_microphone_that_never_opens_is_given_up_on_at_the_limit() {
        let mut world = world().with(|settings| {
            settings.output_sounds = true;
            settings.output_pause_media = true;
        });
        let escape = || world.keys.held().contains(&"Escape".to_string());
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        let audio = world.files().pop().expect("the recorder made its file");
        assert!(escape());

        let said = world.idle_after(|| assert!(world.hands.reach_limit()));
        let failure = NotRecorded {
            name: NotRecordedName::NotStarted,
            message: "The microphone did not start. Try again.".to_string(),
            ended: None,
        };
        assert_eq!(said, Some(failure.clone()));
        assert_eq!(starting.join().unwrap(), Err(failure));
        // As a microphone that would not open: Escape let go, the music
        // playing again, no sound, and nothing left in the folder.
        assert!(!escape());
        eventually(|| world.hands.log() == ["pause media", "open default", "resume music"]);
        eventually(|| world.files().is_empty());

        // A press while the device still has not answered is answered at
        // once, with no ten seconds of its own: refused, and saying why.
        let refused = world.toggle().unwrap_err();
        assert_eq!(
            (refused.name, refused.message.as_str()),
            (NotRecordedName::NotStarted, STILL)
        );
        assert!(matches!(world.engine.read(), Microphone::Idle { .. }));
        assert!(!escape());
        assert_eq!(world.failures().len(), 2);
        assert_eq!(
            world.hands.log(),
            ["pause media", "open default", "resume music", "pause media", "resume music"]
        );

        // The device answers after all, having written more by then: it is
        // closed, what it recorded is deleted, and nothing more is said.
        std::fs::write(world.dir.path().join(&audio), "late audio").unwrap();
        drop(open);
        eventually(|| world.hands.log().last().is_some_and(|last| last == "close"));
        eventually(|| world.files().is_empty());
        assert!(matches!(world.engine.read(), Microphone::Idle { .. }));
        assert!(world.job().is_none());
        assert_eq!(world.failures().len(), 2);

        // And the next press records.
        let started = world.toggle().unwrap();
        assert!(started.recording);
        let stopped = world.toggle().unwrap();
        assert_eq!(stopped.id, started.id);
        assert_eq!(world.job().map(|job| job.id), started.id);
    }

    /// The late answer is the given-up recording's, by its id, even when
    /// the next press is the one opening by then.
    #[test]
    fn a_late_answer_after_the_limit_is_not_taken_for_the_next_press() {
        let mut world = world();
        let open = world.hands.opening.shut();
        let first = world.toggling();
        eventually(|| world.hands.held.lock().unwrap().is_some());
        world.idle_after(|| assert!(world.hands.reach_limit()));
        first.join().unwrap().unwrap_err();

        // The next press is still asking for access when the first answers.
        let ask = world.hands.asking.shut();
        let second = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        drop(open);
        eventually(|| world.hands.log() == ["open default", "close"]);
        a_moment();
        assert_eq!(world.engine.read(), Microphone::Opening);

        drop(ask);
        let started = second.join().unwrap().unwrap();
        assert!(started.recording);
        assert_eq!(world.toggle().unwrap().id, started.id);
        assert_eq!(world.job().map(|job| job.id), started.id);
        assert_eq!(
            world.hands.log(),
            ["open default", "close", "open default", "close"]
        );
    }

    /// The first run's prompt sits in the opening too. Only the device is
    /// timed, from when access is allowed.
    #[test]
    fn a_person_reading_the_permission_prompt_is_never_overdue() {
        let world = world();
        let ask = world.hands.asking.shut();
        let starting = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        a_moment();
        assert!(!world.hands.reach_limit(), "no limit runs while they read");
        assert_eq!(world.engine.read(), Microphone::Opening);

        drop(ask);
        assert!(recording(starting.join().unwrap()));
        // The limit of an opening that finished in time changes nothing.
        assert!(world.hands.reach_limit());
        a_moment();
        assert!(matches!(world.engine.read(), Microphone::Listening { .. }));
        assert!(world.failures().is_empty());
    }

    #[test]
    fn a_file_that_cannot_be_finished_is_handed_over_as_it_is() {
        let mut world = world();
        world.toggle().unwrap();
        *world.hands.unfinished.lock().unwrap() = Some(RecorderError::Failed {
            message: "the disk refused the last second".to_string(),
        });
        let id = world.toggle().unwrap().id.unwrap();
        assert_eq!(world.files(), [format!("working/{id}.webm")]);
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

    /// Its audio grows in `working/` from the first second, under a name
    /// that is no recording's: not listed, and not to be transcribed part
    /// way. Stopped, it is the worker's, and listed once it is finished.
    #[test]
    fn the_recording_under_way_is_not_listed_and_cannot_be_transcribed() {
        let world = world();
        world.toggle().unwrap();
        let audio = world.files().pop().unwrap();
        let id = audio
            .strip_prefix("working/")
            .and_then(|name| name.strip_suffix(".recording.webm"))
            .unwrap();
        assert!(world.folder.list().unwrap().is_empty());
        assert!(world.worker.again(id, Ok(Settings::default())).is_err());
        world.toggle().unwrap();
        assert!(world.folder.list().unwrap().is_empty());
        assert_eq!(world.files(), [format!("working/{id}.webm")]);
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
