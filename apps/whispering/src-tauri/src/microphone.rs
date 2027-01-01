//! The microphone: one state, in memory, that only this module changes. A
//! press (a global shortcut, the window, the pill or the `whispering`
//! command) opens the microphone and records `recordings/<id>.webm`;
//! the next closes it and hands the recording to the worker
//! (`Worker::hand_over`, an in-memory job), which does
//! everything after.
//!
//! One task owns the state and takes one `Input` at a time from one
//! channel, which the shortcuts, the commands, the recorder's signals and
//! its own slow steps all send to. Opening (the system's permission prompt,
//! the device) and closing (finishing the file, handing it over) run
//! elsewhere and post back, so the task never waits. While opening or
//! closing, the pill shows progress and the CLI reports a busy microphone.
//! A recording whose device has not
//! opened within `OPENING` is over at once; what the device answers after
//! that is told apart by its recording's id, and an open device is closed.
//!
//! The settings are read once, as a recording starts: which microphone,
//! whether media pauses and sounds play, and everything the worker does
//! with it after. The shortcuts are told at every change whether a cancel
//! would throw something away (while it listens), which is when they hold
//! Escape (`shortcuts.rs`).
//!
//! Every change is the event `microphone`, to every window; a window that
//! missed some reads the state with `microphone_read`. What a press came to
//! is answered to the window or command that asked. A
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
use crate::worker::{now_ms, Ended, Transcript, Worker};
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
/// idle. The recorder refuses the next press in its own words while that
/// device has still not answered, which may be until Whispering restarts.
const OPENING: Duration = Duration::from_secs(10);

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
    /// Asking for access and opening the device. A press here changes
    /// nothing.
    Opening,
    /// Recording.
    Listening {
        /// The recording this window can stop or discard.
        id: String,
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
    /// The worker could not accept the recording. Any remaining audio stays in History.
    NotSaved,
}

/// The sound that marks a recording starting or stopping.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sound {
    Start,
    Stop,
}

/// A window acts on the recording it displays. Only the CLI and global
/// shortcuts can address whatever happens to be recording when a press lands.
#[derive(Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WindowPress {
    Start,
    Stop { id: String },
    Cancel { id: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Press {
    /// Start recording; one under way goes on.
    Start,
    /// Stop and keep the recording under way. It never starts one, so a
    /// Stop that lands just after a recording ended does nothing.
    Stop,
    /// Start recording, or stop and keep it.
    Toggle,
    /// Stop and throw away what was recorded.
    Cancel,
}

/// What a press is answered: whether it records now, and the id of the
/// recording this press started, or stopped and handed to the worker. A
/// press that kept nothing, found nothing to stop, or was ignored while the
/// microphone opened or closed, has no id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Pressed {
    pub recording: bool,
    pub id: Option<String>,
}

/// The answer to a press that started and stopped nothing.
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
    fn destination(&self) -> crate::paste::Destination;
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
    /// record `recordings/<id>.webm`. Its level and an ending nobody asked
    /// for arrive on `signals`. It blocks until it records or is refused,
    /// which a device may never let it do; while one open has not
    /// answered, another is refused at once.
    fn open(
        &self,
        id: &str,
        settings: Option<&Settings>,
        signals: Signals,
    ) -> Result<(), RecorderError>;
    /// Stop recording and finish the file in place. It blocks.
    fn close(&self) -> Result<StoppedRecording, RecorderError>;
    /// Play `sound`.
    fn sound(&self, sound: Sound);
    /// Tell the windows the microphone is now `microphone`.
    fn say(&self, microphone: &Microphone);
}

enum Target {
    Current,
    Recording(String),
    /// A script must be able to distinguish a busy microphone from idle.
    Command,
}

/// What the microphone's task takes from its channel.
enum Input {
    /// A command can only receive a recording it starts itself.
    Dictate(oneshot::Sender<Answer>, Transcript),
    CallerLeft,
    /// A press; `answer` hears what it came to once the microphone settles.
    Press(Press, Target, Option<oneshot::Sender<Answer>>),
    /// The person was asked for access for the recording `id`, and allowed
    /// it or did not; with what media pause paused before asking, to play
    /// again after.
    Allowed(String, Vec<String>, Result<(), RecorderError>),
    /// The device answered for the recording `id`. The id is kept: a
    /// device may answer after its recording was given up on at the limit,
    /// when the next may already be opening.
    Opened(String, Result<(), RecorderError>),
    /// The device of the recording `id` has had as long to open as one gets.
    Overdue(String),
    /// The recorder said something about the recording `id`. The id is
    /// kept: the recorder may say a recording ended a moment after that
    /// recording was stopped, when the next may already be under way.
    Signal(String, RecordingSignal),
    /// The recorder stopped and finished the file, or could not.
    Stopped(Result<StoppedRecording, RecorderError>),
    /// The closing finished: why it was not handed over, if it was not.
    Closed(Option<NotRecorded>),
}

/// The recording under way, from the press that started it.
struct UnderWay {
    destination: Option<crate::paste::Destination>,
    transcript: Option<Transcript>,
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
}

struct Machine<H: Hands> {
    hands: Arc<H>,
    worker: Worker,
    shortcuts: Shortcuts,
    inputs: mpsc::UnboundedSender<Input>,
    state: watch::Sender<Microphone>,
    /// The recording from its press until its closing finishes.
    under_way: Option<UnderWay>,
    /// The press that opened or closed the microphone, answered once it is
    /// listening or idle. Every other press is answered at once.
    answer: Option<oneshot::Sender<Answer>>,
}

impl<H: Hands> Machine<H> {
    fn set(&self, microphone: Microphone) {
        self.hands.say(&microphone);
        // Escape cancels a recording that listens, and is let go on every
        // way out, since each one comes through here.
        self.shortcuts
            .cancellable(matches!(microphone, Microphone::Listening { .. }));
        self.state.send_replace(microphone);
    }

    /// The microphone is listening or idle: say so, and answer the press
    /// that waited for it what it came to.
    fn settle(&mut self, microphone: Microphone, came: Answer) {
        self.set(microphone);
        if let Some(answer) = self.answer.take() {
            let _ = answer.send(came);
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
            (Input::Dictate(answer, transcript), Microphone::Idle { .. }) => {
                if !transcript.is_closed() {
                    self.open(Some(transcript));
                    self.answer = Some(answer);
                }
            }
            (Input::Dictate(answer, _), _) => drop(answer.send(Ok(NOTHING))),
            (Input::CallerLeft, state) => {
                // A disconnect while transcribing must never cancel a later take.
                if self
                    .under_way
                    .as_ref()
                    .and_then(|take| take.transcript.as_ref())
                    .is_some_and(Transcript::is_closed)
                {
                    match state {
                        Microphone::Listening { .. } => self.close(false),
                        Microphone::Opening => self.unopened(NotRecorded {
                            name: NotRecordedName::NotStarted,
                            message: "The dictation command disconnected.".into(),
                            ended: None,
                        }),
                        _ => {}
                    }
                }
            }
            (
                Input::Press(_, Target::Command, Some(answer)),
                Microphone::Opening | Microphone::Closing,
            ) => {
                let _ = answer.send(Err(NotRecorded {
                    name: NotRecordedName::NotStarted,
                    message: "The microphone is starting or stopping. Wait for it to settle."
                        .into(),
                    ended: None,
                }));
            }
            (Input::Press(press, target, answer), state) => {
                // Check here, after earlier presses in the same queue have taken effect.
                if let Target::Recording(target) = target {
                    if !matches!(&state, Microphone::Listening { id, .. } if *id == target) {
                        if let Some(answer) = answer {
                            let _ = answer.send(Ok(NOTHING));
                        }
                        return;
                    }
                }
                // Answered later: a press that opens or closes the
                // microphone. Every other press changes nothing and is
                // answered now, with what records now.
                let now = match (press, &state) {
                    (Press::Start | Press::Toggle, Microphone::Idle { .. }) => {
                        self.open(None);
                        None
                    }
                    (Press::Stop | Press::Toggle, Microphone::Listening { .. }) => {
                        // Snapshot only an accepted Stop, before file closing and cleanup.
                        if let Some(take) = &mut self.under_way {
                            if take.transcript.is_none()
                                && take.settings.as_ref().is_ok_and(|s| s.output_paste)
                            {
                                take.destination = Some(self.hands.destination());
                            }
                        }
                        self.close(true);
                        None
                    }
                    (Press::Cancel, Microphone::Listening { .. }) => {
                        self.close(false);
                        None
                    }
                    (Press::Start, Microphone::Listening { .. }) => Some(Pressed {
                        recording: true,
                        id: self
                            .under_way
                            .as_ref()
                            .map(|under_way| under_way.id.clone()),
                    }),
                    // Idle with nothing to stop, or opening or closing: the
                    // pill says starting or saving, and a press there is
                    // ignored.
                    _ => Some(NOTHING),
                };
                match (answer, now) {
                    (Some(answer), Some(now)) => drop(answer.send(Ok(now))),
                    (answer, None) => self.answer = answer,
                    (None, Some(_)) => {}
                }
            }
            (Input::Allowed(id, paused, allowed), state) => {
                match self.under_way.as_mut() {
                    Some(under_way) if under_way.id == id => under_way.paused = paused,
                    _ => self.resume(paused),
                }
                if self.opening(&id, &state) {
                    match allowed {
                        Ok(()) => self.open_device(),
                        Err(refused) => self.opened(Err(refused)),
                    }
                }
            }
            (Input::Opened(id, opened), state) => {
                if self.opening(&id, &state) {
                    self.opened(opened);
                } else if opened.is_ok() {
                    self.release(id);
                }
            }
            (Input::Overdue(id), state) => {
                if self.opening(&id, &state) {
                    self.unopened(NotRecorded {
                        name: NotRecordedName::NotStarted,
                        message: "The microphone did not start. Try again.".to_string(),
                        ended: None,
                    });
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
            // A step's answer for a state already left.
            (Input::Stopped(_) | Input::Closed(_), _) => {}
        }
    }

    /// Whether the recording `id` is the one opening now. A device given
    /// up on at the limit answers after it.
    fn opening(&self, id: &str, state: &Microphone) -> bool {
        *state == Microphone::Opening
            && self
                .under_way
                .as_ref()
                .is_some_and(|under_way| under_way.id == id)
    }

    /// Start a recording: read the settings, then pause media when they
    /// ask and ask for microphone access, both off this task.
    fn open(&mut self, transcript: Option<Transcript>) {
        let mut id = recordings::time_id(now_ms());
        // Keep command IDs recognizable in History.
        if transcript.is_some() {
            id.push_str(crate::worker::COMMAND_SUFFIX);
        }
        let settings = self.hands.settings();
        // The file that cannot be read records from the default microphone.
        let using = settings.clone().unwrap_or_default();
        self.under_way = Some(UnderWay {
            destination: None,
            transcript,
            id: id.clone(),
            settings,
            sounds: using.output_sounds,
            paused: Vec::new(),
            heard_at: Instant::now(),
            ended: None,
            keep: false,
        });
        self.set(Microphone::Opening);
        let (hands, inputs) = (self.hands.clone(), self.inputs.clone());
        tauri::async_runtime::spawn(async move {
            // Before the microphone opens and before any sound of ours.
            let paused = match using.output_pause_media {
                true => hands.pause_media().await,
                false => Vec::new(),
            };
            let allowed = tauri::async_runtime::spawn_blocking(move || hands.allow())
                .await
                .unwrap_or_else(|error| Err(failed(error)));
            let _ = inputs.send(Input::Allowed(id, paused, allowed));
        });
    }

    /// Access is allowed: open the device, off this task, and give it
    /// only so long. A person reading the system's prompt took as long as
    /// they took; only the device is timed, from here.
    fn open_device(&mut self) {
        let Some(under_way) = self.under_way.as_ref() else {
            return;
        };
        let (id, hands, inputs) = (
            under_way.id.clone(),
            self.hands.clone(),
            self.inputs.clone(),
        );
        let settings = under_way.settings.as_ref().ok().cloned();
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
        let folder = self.worker.folder.clone();
        self.off_task(
            move || {
                folder.begin_capture(&opening).map_err(failed)?;
                let result = hands.open(&opening, settings.as_ref(), signals);
                if result.is_err() {
                    folder.release_capture(&opening);
                }
                result
            },
            move |opened| Input::Opened(id, opened.unwrap_or_else(|message| Err(failed(message)))),
        );
    }

    fn opened(&mut self, opened: Result<(), RecorderError>) {
        if let Err(error) = opened {
            let name = match error {
                RecorderError::NoInputDevice { .. } => NotRecordedName::NoMicrophone,
                _ => NotRecordedName::NotStarted,
            };
            return self.unopened(NotRecorded {
                name,
                message: error.to_string(),
                ended: None,
            });
        }
        let Some(under_way) = self.under_way.as_mut() else {
            return;
        };
        // Timed from here, when the microphone is open: the clock and the
        // silence count what could be recorded.
        under_way.heard_at = Instant::now();
        let (sounds, ended) = (under_way.sounds, under_way.ended.is_some());
        let id = under_way.id.clone();
        self.settle(
            Microphone::Listening {
                id: id.clone(),
                started_at: now_ms() as f64,
                level: 0.0,
                silent: false,
            },
            Ok(Pressed {
                recording: true,
                id: Some(id),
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

    /// The recording that was opening is over before it began: access was
    /// refused, its microphone would not open, or its device did not answer
    /// within the limit. Resume media and be idle now. Nothing waits for the
    /// device, which may never answer; when it does, `release` closes it.
    fn unopened(&mut self, failure: NotRecorded) {
        let Some(under_way) = self.under_way.take() else {
            return;
        };
        self.resume(under_way.paused);
        // The recorder owns cleanup on failed open. A timeout can still
        // complete, so keep that file protected until the late reply.
        self.idle(Err(failure));
    }

    /// The recording is over and the microphone idle. A failure is why: no note
    /// will say it, so the state does.
    fn idle(&mut self, came: Answer) {
        let failure = came.as_ref().err().cloned();
        self.settle(Microphone::Idle { failure }, came);
    }

    /// A device opened for a recording given up on at the limit: it is
    /// recording for nobody. Close it and delete what it recorded, and say
    /// nothing. The recorder holds one recording at a time and refuses a
    /// second while the first opens, so no later recording can have opened
    /// in the meantime, and the close is this one's.
    fn release(&self, id: String) {
        let (hands, folder) = (self.hands.clone(), self.worker.folder.clone());
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = hands.close() {
                log::warn!("A microphone that opened late was not closed: {error}");
            }
            if let Err(message) = folder.discard(&id) {
                log::warn!("{message}");
            }
        });
    }

    fn signal(&mut self, id: &str, signal: RecordingSignal, state: Microphone) {
        // A recording that is over has nothing to say about this one.
        let Some(under_way) = self
            .under_way
            .as_mut()
            .filter(|under_way| under_way.id == id)
        else {
            return;
        };
        match (signal, state) {
            (RecordingSignal::Level { level }, Microphone::Listening { id, started_at, .. }) => {
                let now = Instant::now();
                if f64::from(level) > HEARD {
                    under_way.heard_at = now;
                }
                let silent = now.duration_since(under_way.heard_at) > QUIET;
                self.set(Microphone::Listening {
                    id,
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
            |stopped| Input::Stopped(stopped.unwrap_or_else(|message| Err(failed(message)))),
        );
    }

    /// The recorder has stopped. Kept, the recording is handed to the
    /// worker in memory; thrown away, its audio is deleted.
    /// Either is disk work, off this task.
    fn stopped(&mut self, stopped: Result<StoppedRecording, RecorderError>) {
        let Some(under_way) = self.under_way.as_mut() else {
            return;
        };
        let (id, worker) = (under_way.id.clone(), self.worker.clone());
        if let Err(error) = &stopped {
            log::warn!("Recording {id} could not be finished: {error}");
        }
        if !under_way.keep {
            return self.off_task(
                move || {
                    // If removal fails, the audio stays available for manual deletion.
                    if let Err(message) = worker.folder.discard(&id) {
                        log::warn!("A cancelled recording was not deleted: {message}");
                    }
                },
                |_| Input::Closed(None),
            );
        }
        // A file that could not be finished still holds what reached the
        // disk, so it is handed over all the same, its length unknown.
        // Stop may beat the recorder's separate Ended signal to this queue.
        let (duration_ms, reason) = match stopped {
            Ok(done) => (done.duration_ms, done.ended_reason.map(Ended::from)),
            Err(_) if under_way.transcript.is_some() => (0, Some(Ended::MicrophoneStopped)),
            Err(_) => (0, None),
        };
        let ended = under_way.ended.or(reason);
        let settings = under_way.settings.clone();
        let transcript = under_way.transcript.take();
        let destination = under_way.destination.take();
        self.off_task(
            move || worker.hand_over(&id, duration_ms, ended, settings, transcript, destination),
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
            answer: None,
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
        let _ = self.inputs.send(Input::Press(press, Target::Current, None));
    }

    /// Press, and answer what it came to: once the microphone is listening
    /// or idle, open and recording or the recording handed to the worker,
    /// for a press that opens or closes it; at once, with nothing started
    /// or stopped, for a press while it opens or closes, which is ignored.
    pub async fn press(&self, press: Press) -> Answer {
        self.press_for(press, Target::Current).await
    }

    pub async fn command(&self, press: Press) -> Answer {
        self.press_for(press, Target::Command).await
    }

    pub async fn dictate(&self, transcript: Transcript) -> Answer {
        let (answer, started) = oneshot::channel();
        let _ = self.inputs.send(Input::Dictate(answer, transcript));
        started.await.unwrap_or(Ok(NOTHING))
    }

    /// Enqueue immediately, in order with other key presses. Only the reply
    /// waits, so a second shortcut can still stop this take.
    pub fn practice(
        &self,
    ) -> impl Future<Output = Result<crate::worker::Review, String>> + Send + use<> {
        let (answer, started) = oneshot::channel();
        let (reply, text) = oneshot::channel();
        let _ = self.inputs.send(Input::Dictate(answer, reply));
        async move {
            let started = started
                .await
                .unwrap_or(Ok(NOTHING))
                .map_err(|failure| failure.message)?;
            if !started.recording {
                return Err("The microphone is busy.".into());
            }
            text.await
                .unwrap_or_else(|_| Err("Recording cancelled. Try again.".into()))
        }
    }

    pub fn caller_left(&self) {
        let _ = self.inputs.send(Input::CallerLeft);
    }

    async fn press_for(&self, press: Press, target: Target) -> Answer {
        let (answer, pressed) = oneshot::channel();
        let _ = self.inputs.send(Input::Press(press, target, Some(answer)));
        pressed.await.unwrap_or(Ok(NOTHING))
    }
}

/// The microphone's hands in the app: the recorder plugin, the system's
/// media controls, the windows and `settings.json`.
struct Desktop<R: Runtime> {
    app: AppHandle<R>,
    data: PathBuf,
}

impl<R: Runtime> Hands for Desktop<R> {
    fn destination(&self) -> crate::paste::Destination {
        crate::paste::Destination::capture()
    }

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

    fn open(
        &self,
        id: &str,
        settings: Option<&Settings>,
        signals: Signals,
    ) -> Result<(), RecorderError> {
        let device = settings.and_then(|s| s.microphone.as_deref());
        let record = |preview| {
            tauri_plugin_epicenter_recorder::record(
                &self.app, &self.data, id, device, signals, preview,
            )
        };
        let Some(model) = settings.and_then(crate::local::preview_model) else {
            return record(None);
        };
        // About two seconds of microphone callbacks, independent of the file queue.
        let (send, receive) = std::sync::mpsc::sync_channel(200);
        record(Some(send))?;
        crate::local::preview(
            self.app.clone(),
            self.data.clone(),
            id.to_owned(),
            model,
            receive,
        );
        Ok(())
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

/// Whether macOS still needs to ask for microphone access.
#[tauri::command]
#[specta::specta]
pub fn microphone_pending() -> bool {
    tauri_plugin_epicenter_recorder::access_pending()
}

/// Ask for permission without opening a stream or starting a recording.
#[tauri::command]
#[specta::specta]
pub async fn microphone_request<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    crate::files::blocking(move || {
        tauri_plugin_epicenter_recorder::allow(&app).map_err(|error| error.to_string())
    })
    .await
}

/// Practice uses the same private reply path as a script. A concurrent
/// recording cannot supply these words, and only Copy changes the clipboard.
#[tauri::command]
#[specta::specta]
pub async fn microphone_practice(
    engine: State<'_, Engine>,
) -> Result<crate::worker::Review, String> {
    engine.practice().await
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

/// Start recording, or stop or cancel the recording shown in the window.
/// Answers with the recording's id once it is listening or idle, or at once
/// for a press ignored while it opens or closes. An error is a press that
/// left no recording handed over.
#[tauri::command]
#[specta::specta]
pub async fn microphone_press(
    engine: State<'_, Engine>,
    press: WindowPress,
) -> Result<Pressed, NotRecorded> {
    match press {
        WindowPress::Start => engine.press(Press::Start).await,
        WindowPress::Stop { id } => engine.press_for(Press::Stop, Target::Recording(id)).await,
        WindowPress::Cancel { id } => engine.press_for(Press::Cancel, Target::Recording(id)).await,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Mutex;

    use tauri_plugin_epicenter_recorder::EndedReason;

    use super::*;
    use crate::shortcuts::tests::Keyboard;
    use crate::worker::{Folder, Job};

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
        /// `recordings/`, where the recorder writes.
        recordings: PathBuf,
        pub(crate) settings: Mutex<Result<Settings, String>>,
        /// Why the microphone will not open, when it will not.
        pub(crate) refuses: Mutex<Option<RecorderError>>,
        /// Why the file cannot be finished, when it cannot.
        unfinished: Mutex<Option<RecorderError>>,
        pub(crate) ended_on_stop: Mutex<Option<EndedReason>>,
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
        fn destination(&self) -> crate::paste::Destination {
            crate::paste::Destination::fixture()
        }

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
            settings: Option<&Settings>,
            signals: Signals,
        ) -> Result<(), RecorderError> {
            let device = settings.and_then(|s| s.microphone.as_deref());
            if std::mem::replace(&mut *self.unanswered.lock().unwrap(), true) {
                return Err(RecorderError::Busy {
                    message: STILL.to_string(),
                });
            }
            let refusal = self.refuses.lock().unwrap().take();
            if refusal.is_none() {
                self.note(format!("open {}", device.unwrap_or("default")));
                std::fs::create_dir_all(&self.recordings).unwrap();
                let path = self.recordings.join(format!("{id}.webm"));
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
                    ended_reason: self.ended_on_stop.lock().unwrap().take(),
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
        pub(crate) handed: mpsc::UnboundedReceiver<Job>,
    }

    /// Idle, after a press that left nothing to say.
    pub(crate) const IDLE: Microphone = Microphone::Idle { failure: None };

    pub(crate) fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let hands = Arc::new(Fake {
            recordings: dir.path().join(crate::files::RECORDINGS),
            settings: Mutex::new(Ok(Settings::default())),
            refuses: Mutex::default(),
            unfinished: Mutex::default(),
            ended_on_stop: Mutex::default(),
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

        /// The files in `recordings/` and legacy `working/`, as `<folder>/<name>`,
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

        fn job(&mut self) -> Option<Job> {
            self.handed.try_recv().ok()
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
    fn stop_carries_a_destination_only_for_automatic_paste() {
        for enabled in [false, true] {
            let mut world = world().with(|s| s.output_paste = enabled);
            assert!(recording(world.toggle()));
            world.engine.key(ShortcutName::Toggle);
            world.until(|state| matches!(state, Microphone::Idle { .. }));
            assert_eq!(world.job().unwrap().has_destination(), enabled);
        }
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
        // Queued before the press answers. Only the original audio exists.
        assert_eq!(world.files(), [format!("recordings/{id}.webm")]);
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

    #[test]
    fn late_window_controls_leave_the_next_recording_alone() {
        let world = world();
        let first = world.press(Press::Start).unwrap();
        world.press(Press::Cancel).unwrap();
        let second = world.press(Press::Start).unwrap();
        assert_ne!(first.id, second.id);
        for press in [Press::Stop, Press::Cancel] {
            assert_eq!(
                wait(
                    world
                        .engine
                        .press_for(press, Target::Recording(first.id.clone().unwrap()))
                ),
                Ok(NOTHING)
            );
            assert_eq!(world.press(Press::Start), Ok(second.clone()));
        }
        assert_eq!(
            wait(
                world
                    .engine
                    .press_for(Press::Stop, Target::Recording(second.id.clone().unwrap()))
            )
            .unwrap()
            .id,
            second.id
        );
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

    /// The pill says starting or saving: a press there is ignored, answered
    /// at once with nothing started or stopped, and the person presses
    /// again. Only the press that opened or closed the microphone waits.
    #[test]
    fn a_press_while_it_opens_or_closes_is_ignored() {
        const ALL: [Press; 4] = [Press::Start, Press::Stop, Press::Toggle, Press::Cancel];
        let mut world = world();
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        for press in ALL {
            assert_eq!(world.press(press), Ok(NOTHING));
            assert_eq!(
                wait(world.engine.command(press)).unwrap_err().name,
                NotRecordedName::NotStarted
            );
        }
        world.engine.key(ShortcutName::Toggle);
        world.engine.key(ShortcutName::Cancel);
        a_moment();
        assert_eq!(world.engine.read(), Microphone::Opening);
        drop(open);
        let started = starting.join().unwrap().unwrap();
        assert!(started.recording);

        let close = world.hands.closing.shut();
        let stopping = world.toggling();
        world.until(|microphone| *microphone == Microphone::Closing);
        for press in ALL {
            assert_eq!(world.press(press), Ok(NOTHING));
            assert_eq!(
                wait(world.engine.command(press)).unwrap_err().name,
                NotRecordedName::NotStarted
            );
        }
        a_moment();
        assert_eq!(world.engine.read(), Microphone::Closing);
        drop(close);
        assert_eq!(stopping.join().unwrap().unwrap().id, started.id);
        // Kept, though a cancel came while it closed, and handed over once.
        assert_eq!(world.job().map(|job| job.id), started.id);
        assert!(world.job().is_none());
        assert_eq!(world.hands.log(), ["open default", "close"]);
        assert!(world.failures().is_empty());
    }

    /// Access turned off or refused at the prompt (no device is asked), or
    /// a device that will not open: the press fails, every window is told
    /// once, what was paused plays again, and the next press tries again.
    #[test]
    fn a_microphone_not_allowed_or_that_will_not_open_is_the_press_s_failure() {
        for denied in [true, false] {
            let mut world = world().with(|settings| settings.output_pause_media = true);
            let refusal = Some(RecorderError::PermissionDenied {
                message: "Microphone access is off".to_string(),
            });
            match denied {
                true => *world.hands.denies.lock().unwrap() = refusal,
                false => *world.hands.refuses.lock().unwrap() = refusal,
            }
            let failure = world.toggle().unwrap_err();
            assert_eq!(
                failure,
                NotRecorded {
                    name: NotRecordedName::NotStarted,
                    message: "Microphone access is off".to_string(),
                    ended: None
                },
                "denied: {denied}"
            );
            // No note will say it, so the microphone does, to every window.
            assert_eq!(
                world.engine.read(),
                Microphone::Idle {
                    failure: Some(failure.clone())
                }
            );
            assert_eq!(world.failures(), [failure]);
            assert!(world.job().is_none());
            eventually(|| world.hands.log() == ["pause media", "resume music"]);
            eventually(|| world.files().is_empty());
            if denied {
                assert!(!world.hands.reach_limit(), "no device was timed");
            }
            assert!(recording(world.toggle()));
            assert_eq!(world.failures().len(), 1, "told once");
        }
    }

    #[test]
    fn practice_is_private_and_the_registered_toggle_still_stops_it() {
        let mut world = world();
        let reply = world.engine.practice();
        world.until(|state| matches!(state, Microphone::Listening { .. }));
        assert!(wait(world.engine.practice()).is_err());
        world.engine.key(ShortcutName::Toggle);
        world.until(|state| matches!(state, Microphone::Idle { .. }));
        let job = world.job().unwrap();
        assert!(job.id.ends_with(crate::worker::COMMAND_SUFFIX));
        drop(job);
        assert!(wait(reply).is_err());

        assert!(recording(world.toggle()));
        assert!(wait(world.engine.practice()).is_err());
        world.engine.key(ShortcutName::Toggle);
        world.until(|state| matches!(state, Microphone::Idle { .. }));
        assert!(!world
            .job()
            .unwrap()
            .id
            .ends_with(crate::worker::COMMAND_SUFFIX));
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

    /// Held while idle, Escape would be taken from every other app, and a
    /// cancel while it opens or closes does nothing.
    #[test]
    fn escape_is_held_only_while_it_listens_and_let_go_on_every_way_out() {
        const TOGGLE: &str = "CommandOrControl+Shift+Semicolon";
        let world = world();
        let escape = || world.keys.held().contains(&"Escape".to_string());
        assert_eq!(world.keys.held(), [TOGGLE]);

        // Stopped, and kept.
        let open = world.hands.opening.shut();
        let starting = world.toggling();
        world.until(|microphone| *microphone == Microphone::Opening);
        assert!(!escape(), "not held while it opens");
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
        assert_eq!(world.keys.held(), [TOGGLE]);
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
        assert_eq!(world.files(), [format!("recordings/{}.webm", job.id)]);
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

    /// Stop needs no filesystem mutation, even when the disk filled.
    #[cfg(unix)]
    #[test]
    fn handover_needs_no_directory_write_after_the_disk_fills() {
        use std::os::unix::fs::PermissionsExt;
        let mut world = world();
        world.toggle().unwrap();
        let audio = world.files();
        let signals = world.hands.signals();
        let working = world.dir.path().join(crate::files::RECORDINGS);
        std::fs::set_permissions(&working, std::fs::Permissions::from_mode(0o555)).unwrap();
        let last = world.idle_after(|| signals(ended(EndedReason::StorageFailed)));
        std::fs::set_permissions(&working, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(last.is_none());
        assert_eq!(world.job().unwrap().ended, Some(Ended::DiskFull));
        assert_eq!(world.files(), audio, "the audio is kept as it was");
        assert!(recording(world.toggle()));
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
        assert!(!escape(), "not held while it opens");

        let said = world.idle_after(|| assert!(world.hands.reach_limit()));
        let failure = NotRecorded {
            name: NotRecordedName::NotStarted,
            message: "The microphone did not start. Try again.".to_string(),
            ended: None,
        };
        assert_eq!(said, Some(failure.clone()));
        assert_eq!(starting.join().unwrap(), Err(failure));
        // As a microphone that would not open: the music playing again, no
        // sound, and the pending file hidden until the device answers.
        eventually(|| world.hands.log() == ["pause media", "open default", "resume music"]);
        assert!(world.folder.list().unwrap().is_empty());

        // A press while the device still has not answered is refused by
        // the recorder at once, in its own words.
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
            [
                "pause media",
                "open default",
                "resume music",
                "pause media",
                "resume music"
            ]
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
        assert_eq!(world.files(), [format!("recordings/{id}.webm")]);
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

    /// Its audio grows in `recordings/` from the first second, not listed, and not to be transcribed part
    /// way.
    #[test]
    fn the_recording_under_way_is_not_listed_and_cannot_be_transcribed() {
        let world = world();
        world.toggle().unwrap();
        let audio = world.files().pop().unwrap();
        let id = audio
            .strip_prefix("recordings/")
            .and_then(|name| name.strip_suffix(".webm"))
            .unwrap();
        assert!(world.folder.list().unwrap().is_empty());
        assert!(world.worker.again(id, Ok(Settings::default())).is_err());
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
}
