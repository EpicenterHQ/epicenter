//! The worker: finishes recordings one at a time, oldest first. A recording
//! the microphone has stopped is handed here (`Worker::finish`, from
//! `microphone.rs`), and from then on: the note says `transcribing`, the audio is
//! transcribed with the dictionary's hints and replacements, the note says
//! `cleaning` while cleanup runs, the text goes to the clipboard and is
//! pasted when that is asked for and allowed, and the note says what became
//! of it.
//!
//! One channel is the queue, and one task takes from it, so recordings are
//! finished in the order they were handed over without any ordering code.
//! The settings are read once, when a recording starts, and ride with it:
//! cleanup uses those same settings. Retention reads them afresh: at launch, and after
//! each recording.
//!
//! `Folder` is the one owner of `recordings/`: every write, delete, edit and
//! the retention sweep take its lock, which also guards the ids being worked
//! on, and every change it makes emits `recordings-changed` with the id and
//! nothing else (a retention sweep emits one, with no id). So deleting a recording cancels it (the worker's writes
//! refuse a recording that is gone, and nothing goes out for one), an edit
//! waits until the recording is finished, and retention never deletes one
//! still queued or in progress.
//!
//! The folder also says what the latest press came to, as the event
//! `outcome`: what its recording's note says at each step, or the failure
//! of a press that left no note. Each is said once, to every window, and
//! kept nowhere: only the latest recording's id is held, so an earlier one
//! that finishes later says nothing over a newer one.

use std::collections::BTreeSet;
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_epicenter_recorder::EndedReason;
use tokio::sync::{mpsc, oneshot};

use crate::audio::AudioSource;
use crate::cleanup::{self, Cleanup};
use crate::dictionary::Transcript;
use crate::recordings::{
    self, CopiedProblem, FailedProblem, KeptProblem, Listed, NotUpdated, PastedProblem, Recording,
};
use crate::settings::{Settings, Transcriber};
use crate::{files, keys, local, paste, servers};

/// The event a note's change sends to every window, with `RecordingChanged`.
pub const RECORDINGS_CHANGED: &str = "recordings-changed";

/// Which recording changed: its id alone, or null when a retention sweep
/// deleted recordings. A screen reads the notes themselves.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RecordingChanged {
    pub id: Option<String>,
}

/// The event that says what the latest press came to, with `Outcome`, or
/// null when there is none now: a new take began, or its recording was
/// deleted.
pub const OUTCOME: &str = "outcome";

/// What the latest press came to. A window shows it and keeps no other
/// copy; it is said once, so a window that loads later hears nothing old.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    /// The latest recording, and what became of it so far, as its note
    /// says. While it is transcribed again the note does not say so yet.
    Recording { id: String, recording: Recording },
    /// No recording has a note to say what happened, so this does.
    Failed { failure: NotRecorded },
}

/// A failure no note says: a press that left no recording with a note, or a
/// saved recording that could not be transcribed again.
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
    /// The recording's note could not be written. Its audio is kept.
    NotSaved,
    /// A saved recording was refused another transcription: it has no
    /// audio, or the worker has stopped.
    NotTranscribedAgain,
}

/// Why the microphone ended a recording on its own, as the recorder said
/// it. It outranks every problem after it, so the note says it whatever
/// came next.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub enum Ended {
    MicrophoneDisconnected,
    MicrophoneAccessOff,
    MicrophoneStopped,
    DiskFull,
}

impl From<EndedReason> for Ended {
    fn from(reason: EndedReason) -> Self {
        match reason {
            EndedReason::DeviceDisconnected => Self::MicrophoneDisconnected,
            EndedReason::PermissionRevoked => Self::MicrophoneAccessOff,
            EndedReason::StreamFailed => Self::MicrophoneStopped,
            EndedReason::StorageFailed => Self::DiskFull,
        }
    }
}

impl From<Ended> for PastedProblem {
    fn from(ended: Ended) -> Self {
        match ended {
            Ended::MicrophoneDisconnected => Self::MicrophoneDisconnected,
            Ended::MicrophoneAccessOff => Self::MicrophoneAccessOff,
            Ended::MicrophoneStopped => Self::MicrophoneStopped,
            Ended::DiskFull => Self::DiskFull,
        }
    }
}

impl From<Ended> for CopiedProblem {
    fn from(ended: Ended) -> Self {
        match ended {
            Ended::MicrophoneDisconnected => Self::MicrophoneDisconnected,
            Ended::MicrophoneAccessOff => Self::MicrophoneAccessOff,
            Ended::MicrophoneStopped => Self::MicrophoneStopped,
            Ended::DiskFull => Self::DiskFull,
        }
    }
}

impl From<Ended> for KeptProblem {
    fn from(ended: Ended) -> Self {
        match ended {
            Ended::MicrophoneDisconnected => Self::MicrophoneDisconnected,
            Ended::MicrophoneAccessOff => Self::MicrophoneAccessOff,
            Ended::MicrophoneStopped => Self::MicrophoneStopped,
            Ended::DiskFull => Self::DiskFull,
        }
    }
}

/// Why a transcription gave no text: the problem a note names, and the
/// cause's own message.
#[derive(Debug, Clone, PartialEq)]
pub struct Unheard {
    pub problem: FailedProblem,
    pub message: String,
}

impl From<servers::ServerError> for Unheard {
    fn from(error: servers::ServerError) -> Self {
        let problem = match error {
            servers::ServerError::Unauthorized { .. } => FailedProblem::NoKey,
            _ => FailedProblem::NotTranscribed,
        };
        Self {
            problem,
            message: error.into_message(),
        }
    }
}

impl From<local::LocalError> for Unheard {
    fn from(error: local::LocalError) -> Self {
        match error {
            local::LocalError::ModelMissing { message } => Self {
                problem: FailedProblem::NoModel,
                message,
            },
            local::LocalError::NoAudio { message } | local::LocalError::Failed { message } => {
                Self {
                    problem: FailedProblem::NotTranscribed,
                    message,
                }
            }
        }
    }
}

/// A recording for the worker to finish.
#[derive(Debug, Clone)]
pub struct Job {
    pub id: String,
    pub duration_ms: u32,
    /// Why the microphone ended it, when no one asked it to stop.
    pub ended: Option<Ended>,
    /// The settings when it started recording (or, transcribed again, when
    /// that was asked), or why they could not be read.
    pub settings: Result<Settings, String>,
    /// Transcribed again from the reading pane: its note is left as it was
    /// until the try ends, and the text is copied, never pasted, since the
    /// person may be in another app by now.
    pub again: bool,
}

/// What the worker takes from its channel.
pub enum Work {
    /// Finish a recording.
    Recording(Job),
    /// The text of an audio file, for the `whispering` command: transcribed
    /// and cleaned up, never saved, copied or pasted.
    File {
        path: String,
        settings: Result<Settings, String>,
        reply: oneshot::Sender<Result<String, String>>,
    },
}

/// What the windows are told.
pub enum Told<'a> {
    /// A recording changed: which, or None for the ones a retention sweep
    /// deleted.
    Changed(Option<&'a str>),
    /// What the latest press came to, or None when a new take began or its
    /// recording was deleted.
    Outcome(Option<&'a Outcome>),
}

type Tell = Box<dyn Fn(Told<'_>) + Send + Sync>;

/// `recordings/`, and the ids queued or being worked on. Every change to the
/// folder holds the one lock, so a delete, an edit or the retention sweep
/// never lands inside a worker's write, and every change says which
/// recording it was.
pub struct Folder {
    dir: PathBuf,
    in_flight: Mutex<BTreeSet<String>>,
    /// The recording the microphone is writing now, if any. Its audio grows
    /// in the folder, and it is no one's to list or transcribe until it
    /// stops.
    live: Mutex<Option<String>>,
    /// The recording the latest press made or transcribed again, whose
    /// every step is an outcome, and what was last said of it. None after
    /// a press that left no recording. Locked after `in_flight`, never
    /// before.
    latest: Mutex<Option<(String, Recording)>>,
    tell: Tell,
}

impl Folder {
    pub fn new(dir: PathBuf, tell: Tell) -> Self {
        Self {
            dir,
            in_flight: Mutex::new(BTreeSet::new()),
            live: Mutex::new(None),
            latest: Mutex::new(None),
            tell,
        }
    }

    fn changed(&self, id: Option<&str>) {
        (self.tell)(Told::Changed(id));
    }

    fn latest(&self) -> MutexGuard<'_, Option<(String, Recording)>> {
        self.latest
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The recording `id` is the latest now, and `recording` is what has
    /// become of it so far.
    fn begun(&self, id: &str, recording: Recording) {
        let mut latest = self.latest();
        *latest = Some((id.to_string(), recording.clone()));
        let id = id.to_string();
        (self.tell)(Told::Outcome(Some(&Outcome::Recording { id, recording })));
    }

    /// Say what has become of the recording `id`, when it is still the
    /// latest: an earlier one that finishes later says nothing over a
    /// newer one, or over a newer press's failure. A step that leaves it
    /// as it was last said (its text saved, still `transcribing`) says
    /// nothing again.
    fn say(&self, id: &str, recording: &Recording) {
        let mut latest = self.latest();
        let Some((_, said)) = latest.as_mut().filter(|(latest, _)| latest == id) else {
            return;
        };
        if said == recording {
            return;
        }
        said.clone_from(recording);
        let (id, recording) = (id.to_string(), recording.clone());
        (self.tell)(Told::Outcome(Some(&Outcome::Recording { id, recording })));
    }

    /// The latest press left no note to say what happened: say it, once.
    pub fn unrecorded(&self, failure: NotRecorded) {
        let mut latest = self.latest();
        *latest = None;
        (self.tell)(Told::Outcome(Some(&Outcome::Failed { failure })));
    }

    fn hold(&self) -> MutexGuard<'_, BTreeSet<String>> {
        self.in_flight
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn has(&self, id: &str, extension: &str) -> bool {
        recordings::is_id(id) && self.dir.join(format!("{id}.{extension}")).exists()
    }

    fn live(&self) -> MutexGuard<'_, Option<String>> {
        self.live
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The microphone is about to record `id`: until it stops, the list
    /// leaves it out and it cannot be transcribed.
    ///
    /// A new take clears how the last one ended, so the windows are told
    /// there is no outcome now. One the worker still has stays the latest,
    /// and goes on saying what becomes of it.
    pub fn record(&self, id: &str) {
        let in_flight = self.hold();
        *self.live() = Some(id.to_string());
        let mut latest = self.latest();
        if !latest.as_ref().is_some_and(|(id, _)| in_flight.contains(id)) {
            *latest = None;
            (self.tell)(Told::Outcome(None));
        }
    }

    /// Take the recording the microphone just stopped: its note says
    /// `transcribing`, and its id is in flight until the worker is done
    /// with it. The id is the microphone's own and new, so nothing else
    /// can have it in flight. A note that cannot be written leaves the
    /// audio, listed with no note.
    pub fn begin(&self, id: &str, duration_ms: u32) -> Result<(), String> {
        let mut in_flight = self.hold();
        self.live().take_if(|live| live == id);
        let written =
            recordings::write(&self.dir, id, &Recording::Transcribing { duration_ms }, "");
        if written.is_ok() {
            in_flight.insert(id.to_string());
            self.begun(id, Recording::Transcribing { duration_ms });
        }
        self.changed(Some(id));
        written
    }

    /// Throw away the recording the microphone just stopped, or could not
    /// start: whatever audio it left is deleted.
    pub fn discard(&self, id: &str) -> Result<(), String> {
        let _held = self.hold();
        self.live().take_if(|live| live == id);
        let removed = recordings::remove(&self.dir, id);
        self.changed(Some(id));
        removed
    }

    /// Take a saved recording to transcribe again, and answer its length;
    /// None when it is in flight already, which a second press of
    /// Transcribe is and changes nothing. Its note is not touched: the list
    /// and the outcome say it is transcribing. A quit part way leaves the
    /// note as it was. Refused for a recording with no
    /// audio.
    pub fn begin_again(&self, id: &str) -> Result<Option<u32>, String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording's id"));
        }
        let mut in_flight = self.hold();
        if in_flight.contains(id) {
            return Ok(None);
        }
        if self.live().as_deref() == Some(id) {
            return Err("This recording is still being recorded.".to_string());
        }
        if !self.has(id, "webm") {
            return Err("This recording has no audio to transcribe.".to_string());
        }
        let note = recordings::read(&self.dir, &[id.to_string()])?.pop();
        let duration_ms = note.map_or(0, |note| note.recording.duration_ms());
        in_flight.insert(id.to_string());
        self.changed(Some(id));
        self.begun(id, Recording::Transcribing { duration_ms });
        Ok(Some(duration_ms))
    }

    /// Write `recording` over the note of `id`, with `text` or the body it
    /// has. Audio with no note gets one; a recording that was deleted is
    /// not brought back.
    pub fn update(
        &self,
        id: &str,
        recording: &Recording,
        text: Option<&str>,
    ) -> Result<(), NotUpdated> {
        let _held = self.hold();
        let written = if !self.has(id, "md") && self.has(id, "webm") {
            recordings::write(&self.dir, id, recording, text.unwrap_or_default())
                .map_err(NotUpdated::Failed)
        } else {
            recordings::update(&self.dir, id, recording, text)
        };
        if written.is_ok() {
            self.changed(Some(id));
            self.say(id, recording);
        }
        written
    }

    /// Whether the recording `id` is still there, as a note or as audio:
    /// deleting one cancels it.
    pub fn is_there(&self, id: &str) -> bool {
        let _held = self.hold();
        self.has(id, "md") || self.has(id, "webm")
    }

    /// The worker is done with `id`.
    pub fn done(&self, id: &str) {
        self.hold().remove(id);
        self.changed(Some(id));
    }

    /// Replace the text of the recording `id` with a person's own. Only the
    /// body changes; audio with no note gets one, as `copied`. Refused while
    /// the recording is queued or being worked on, so the worker never
    /// writes over an edit, and for a recording that is gone.
    pub fn edit(&self, id: &str, text: &str) -> Result<(), String> {
        let in_flight = self.hold();
        if in_flight.contains(id) {
            return Err(
                "This recording is still being transcribed. Edit it once it is done.".to_string(),
            );
        }
        let recording = match recordings::read(&self.dir, &[id.to_string()])?.pop() {
            Some(note) => note.recording,
            None if self.has(id, "webm") => Recording::Copied {
                duration_ms: 0,
                original: None,
                problem: None,
                reason: None,
            },
            None => return Err("This recording was deleted.".to_string()),
        };
        recordings::write(&self.dir, id, &recording, text)?;
        self.changed(Some(id));
        Ok(())
    }

    /// Delete the recording `id`, note and audio. One being worked on is
    /// cancelled: the worker writes nothing more for it and nothing goes out.
    /// A delete that failed says the recording changed too: its audio may be
    /// gone.
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let _held = self.hold();
        let removed = recordings::remove(&self.dir, id);
        self.changed(Some(id));
        // The latest has nothing left to say.
        if self.latest().take_if(|(latest, _)| latest == id).is_some() {
            (self.tell)(Told::Outcome(None));
        }
        removed
    }

    /// The recordings made more than `keep_days` days before `now`
    /// (milliseconds since 1970) that are not in `in_flight`: what retention
    /// deletes. Only names are read.
    fn older(
        &self,
        in_flight: &BTreeSet<String>,
        keep_days: u32,
        now: i64,
    ) -> Result<Vec<String>, String> {
        if keep_days == 0 {
            return Err("Recordings are kept for at least one day.".to_string());
        }
        Ok(recordings::ids(&self.dir)?
            .into_keys()
            .filter(|id| recordings::is_older(id, keep_days, now) && !in_flight.contains(id))
            .collect())
    }

    /// How many recordings `delete_older` would delete now.
    pub fn count_older(&self, keep_days: u32, now: i64) -> Result<usize, String> {
        Ok(self.older(&self.hold(), keep_days, now)?.len())
    }

    /// Delete every recording made more than `keep_days` days before `now`,
    /// note and audio, but one still queued or being worked on. Answers the
    /// ids deleted. One event says so, however many went, and when a delete
    /// failed part way.
    pub fn delete_older(&self, keep_days: u32, now: i64) -> Result<Vec<String>, String> {
        let in_flight = self.hold();
        let old = self.older(&in_flight, keep_days, now)?;
        let removed = old
            .iter()
            .try_for_each(|id| recordings::remove(&self.dir, id));
        if !old.is_empty() {
            self.changed(None);
        }
        removed.map(|()| old)
    }

    /// Every recording, oldest first, with its current status. The one the
    /// microphone is writing now is left out until it stops.
    pub fn list(&self) -> Result<Vec<Listed>, String> {
        let mut listed = recordings::list(&self.dir)?;
        let in_flight = self.hold().clone();
        if let Some(live) = self.live().clone() {
            listed.retain(|recording| recording.id != live);
        }
        for recording in &mut listed {
            if in_flight.contains(&recording.id)
                && !recording.note.as_ref().is_some_and(Recording::is_busy)
            {
                recording.note = Some(Recording::Transcribing {
                    duration_ms: recording.note.as_ref().map_or(0, Recording::duration_ms),
                });
            }
        }
        Ok(listed)
    }

    /// Mark each note a session that ended left `transcribing` or `cleaning`
    /// as kept and `Interrupted`, with the text it holds. Nothing is
    /// transcribed: the person presses Transcribe if they want it. Audio
    /// with no note is left as it is. Answers the ids marked.
    pub fn recover(&self) -> Result<Vec<String>, String> {
        let busy: Vec<(String, u32)> = recordings::list(&self.dir)?
            .into_iter()
            .filter_map(|listed| {
                let note = listed.note.filter(Recording::is_busy)?;
                Some((listed.id, note.duration_ms()))
            })
            .collect();
        let mut marked = Vec::new();
        for (id, duration_ms) in busy {
            let in_flight = self.hold();
            // Handed over since the list was read: this session's own.
            if in_flight.contains(&id) {
                continue;
            }
            let interrupted = Recording::Kept {
                duration_ms,
                problem: KeptProblem::Interrupted,
                reason: None,
            };
            match recordings::update(&self.dir, &id, &interrupted, None) {
                Ok(()) => {
                    self.changed(Some(&id));
                    marked.push(id);
                }
                Err(NotUpdated::Gone) => {}
                Err(NotUpdated::Failed(message)) => return Err(message),
            }
        }
        Ok(marked)
    }
}

/// How text that reached the clipboard went on.
#[derive(Debug, Clone, PartialEq)]
pub enum Delivered {
    /// Copied, and no paste was asked for or allowed here.
    Copied,
    /// Copied, then pasted in the app in front.
    Pasted,
    /// Copied, and the paste did not land; the cause's message.
    NotPasted(String),
}

/// Everything the worker does outside the folder, so a test can stand in
/// for the servers, the clipboard, the keyboard, the window and the
/// settings file.
pub trait Hands: Send + Sync + 'static {
    /// The transcript of `source` from `with`, in `language` when one is set.
    fn transcribe(
        &self,
        source: AudioSource,
        with: Transcriber,
        language: Option<String>,
    ) -> impl Future<Output = Result<Transcript, Unheard>> + Send;
    /// `text` cleaned up as `settings` say.
    fn clean(&self, settings: Settings, text: String) -> impl Future<Output = Cleanup> + Send;
    /// Put `text` on the clipboard, or say why it could not; then, when
    /// `may_paste` and Whispering's own window is not in front, press the
    /// paste keys.
    fn deliver(
        &self,
        text: &str,
        may_paste: bool,
    ) -> impl Future<Output = Result<Delivered, String>> + Send;
    /// The settings as the file holds them now.
    fn settings(&self) -> Result<Settings, String>;
}

/// Now, in milliseconds since 1970.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

/// Finish what comes down `work`, one at a time, until it closes. First,
/// notes a session that ended left unfinished are marked interrupted, and
/// recordings older than the settings keep are deleted.
pub async fn run<H: Hands>(
    folder: Arc<Folder>,
    hands: Arc<H>,
    mut work: mpsc::UnboundedReceiver<Work>,
) {
    let recovering = folder.clone();
    match tauri::async_runtime::spawn_blocking(move || recovering.recover()).await {
        Ok(Ok(_)) => {}
        Ok(Err(message)) => log::warn!("Unfinished recordings could not be marked: {message}"),
        Err(error) => log::warn!("Unfinished recordings could not be marked: {error}"),
    }
    sweep(&folder, &hands).await;
    while let Some(next) = work.recv().await {
        match next {
            Work::Recording(job) => settle(&folder, &hands, job).await,
            Work::File {
                path,
                settings,
                reply,
            } => {
                // A step that panics answers so, and the worker goes on.
                let text = tauri::async_runtime::spawn(file_text(hands.clone(), path, settings))
                    .await
                    .unwrap_or_else(|error| Err(format!("Transcription stopped: {error}")));
                let _ = reply.send(text);
            }
        }
    }
}

/// Delete the recordings older than the settings keep now, when they keep a
/// limit. The settings are read here, not taken from a recording, so
/// choosing "Forever" while recordings wait deletes nothing.
async fn sweep<H: Hands>(folder: &Arc<Folder>, hands: &Arc<H>) {
    let (folder, hands) = (folder.clone(), hands.clone());
    let swept = tauri::async_runtime::spawn_blocking(move || {
        match hands.settings()?.recordings_keep_days {
            Some(keep_days) => folder.delete_older(keep_days.get(), now_ms()).map(drop),
            None => Ok(()),
        }
    })
    .await;
    match swept {
        Ok(Ok(())) => {}
        Ok(Err(message)) => log::warn!("Old recordings could not be deleted: {message}"),
        Err(error) => log::warn!("Old recordings could not be deleted: {error}"),
    }
}

/// End a try that made no new text: its note says `recording`, and keeps
/// the text it has. So a recording transcribed again that fails is marked
/// as a new one is, whether or not it is still the latest.
fn unmade(folder: &Folder, id: &str, recording: Recording) {
    if let Err(NotUpdated::Failed(message)) = folder.update(id, &recording, None) {
        log::warn!("{message}");
    }
}

/// Finish `job`, and then let go of its id and sweep away old recordings.
/// A step that panics still ends the recording: the note never stays
/// `transcribing` or `cleaning`.
async fn settle<H: Hands>(folder: &Arc<Folder>, hands: &Arc<H>, job: Job) {
    let (id, duration_ms) = (job.id.clone(), job.duration_ms);
    let finishing = tauri::async_runtime::spawn(finish(folder.clone(), hands.clone(), job));
    if let Err(error) = finishing.await {
        unmade(
            folder,
            &id,
            Recording::Failed {
                duration_ms,
                problem: FailedProblem::NotTranscribed,
                reason: format!("Transcription stopped: {error}"),
            },
        );
    }
    folder.done(&id);
    sweep(folder, hands).await;
}

/// The transcript of `source` from what the settings choose, in their
/// language; None when neither a model on this computer nor a server is
/// set up.
async fn hear<H: Hands>(
    hands: &H,
    settings: &Settings,
    source: AudioSource,
) -> Option<Result<Transcript, Unheard>> {
    let transcriber = settings.transcriber()?;
    let language =
        Some(settings.transcription_language.clone()).filter(|language| !language.is_empty());
    Some(hands.transcribe(source, transcriber, language).await)
}

/// Transcribe the recording, clean up its text, deliver it, and write each
/// step to its note.
async fn finish<H: Hands>(folder: Arc<Folder>, hands: Arc<H>, job: Job) {
    let Job {
        id,
        duration_ms,
        ended,
        settings,
        again,
    } = job;
    // Write `recording`, with `text` or the body the note has. False when
    // the recording is gone: it was deleted, and nothing more is done.
    let write =
        |recording: &Recording, text: Option<&str>| match folder.update(&id, recording, text) {
            Ok(()) => true,
            Err(NotUpdated::Gone) => false,
            // The text still goes out: the words matter more than the note.
            Err(NotUpdated::Failed(message)) => {
                log::warn!("{message}");
                true
            }
        };
    let unmade = |recording| unmade(&folder, &id, recording);

    // Settings that cannot be read transcribe nothing, rather than guess.
    let settings = match settings {
        Ok(settings) => settings,
        Err(reason) => {
            return unmade(Recording::Failed {
                duration_ms,
                problem: FailedProblem::NotTranscribed,
                reason,
            })
        }
    };
    let source = AudioSource::Recording { id: id.clone() };
    let Some(heard) = hear(&*hands, &settings, source).await else {
        return unmade(Recording::Kept {
            duration_ms,
            problem: ended.map_or(KeptProblem::NoTranscriber, KeptProblem::from),
            reason: None,
        });
    };
    let Transcript { original, text } = match heard {
        Ok(transcript) => transcript,
        Err(Unheard { problem, message }) => {
            return unmade(Recording::Failed {
                duration_ms,
                problem,
                reason: message,
            })
        }
    };
    if original.is_empty() {
        return unmade(Recording::Kept {
            duration_ms,
            problem: ended.map_or(KeptProblem::NoSpeech, KeptProblem::from),
            reason: None,
        });
    }

    // A new recording's text is saved before cleanup or delivery is tried.
    // One transcribed again keeps its note as it was until delivery ends.
    if !again {
        let saying = if cleanup::will_clean(&settings, &text) {
            Recording::Cleaning { duration_ms }
        } else {
            Recording::Transcribing { duration_ms }
        };
        if !write(&saying, Some(&text)) {
            return;
        }
    } else if !folder.is_there(&id) {
        // Deleted while it was transcribed: its text goes to no server.
        return;
    }
    let may_paste = !again && settings.output_paste;
    let (text, not_cleaned) = match hands.clean(settings, text.clone()).await {
        Cleanup::Cleaned { text } => (text, None),
        Cleanup::Skipped => (text, None),
        Cleanup::NotCleaned { reason } => (text, Some(reason)),
    };

    // Deleting the recording cancels it: nothing goes out for one that is gone.
    if !folder.is_there(&id) {
        return;
    }
    let recording = match hands.deliver(&text, may_paste).await {
        Ok(went) => delivered(duration_ms, ended, &original, &text, not_cleaned, went),
        Err(reason) => Recording::Failed {
            duration_ms,
            problem: FailedProblem::NotCopied,
            reason,
        },
    };
    write(&recording, Some(&text));
}

/// What became of text that reached the clipboard. It carries one problem,
/// the first that happened: the microphone ending the recording, then
/// cleanup, then the paste. `original` is kept when the text is no longer
/// the server's own words.
fn delivered(
    duration_ms: u32,
    ended: Option<Ended>,
    original: &str,
    text: &str,
    not_cleaned: Option<String>,
    went: Delivered,
) -> Recording {
    let original = (original != text).then(|| original.to_string());
    if went == Delivered::Pasted {
        let (problem, reason) = match (ended, not_cleaned) {
            (Some(ended), _) => (Some(ended.into()), None),
            (None, Some(reason)) => (Some(PastedProblem::NotCleaned), Some(reason)),
            (None, None) => (None, None),
        };
        return Recording::Pasted {
            duration_ms,
            original,
            problem,
            reason,
        };
    }
    let (problem, reason) = match (ended, not_cleaned, went) {
        (Some(ended), _, _) => (Some(ended.into()), None),
        (None, Some(reason), _) => (Some(CopiedProblem::NotCleaned), Some(reason)),
        (None, None, Delivered::NotPasted(reason)) => {
            (Some(CopiedProblem::NotPasted), Some(reason))
        }
        (None, None, _) => (None, None),
    };
    Recording::Copied {
        duration_ms,
        original,
        problem,
        reason,
    }
}

/// The text of the audio file at `path`, transcribed and cleaned up as
/// `settings` say; empty when no speech was heard, and without cleanup
/// when cleanup could not improve it.
async fn file_text<H: Hands>(
    hands: Arc<H>,
    path: String,
    settings: Result<Settings, String>,
) -> Result<String, String> {
    let settings = settings?;
    let heard = hear(&*hands, &settings, AudioSource::File { path })
        .await
        .ok_or_else(|| "No transcription server is set.".to_string())?
        .map_err(|unheard| unheard.message)?;
    if heard.original.is_empty() {
        return Ok(String::new());
    }
    Ok(match hands.clean(settings, heard.text.clone()).await {
        Cleanup::Cleaned { text } => text,
        _ => heard.text,
    })
}

/// The worker as the app holds it: the folder and the queue.
#[derive(Clone)]
pub struct Worker {
    pub folder: Arc<Folder>,
    pub work: mpsc::UnboundedSender<Work>,
}

impl Worker {
    /// Hand over the recording the microphone just stopped: its note says
    /// `transcribing` when this answers, and the worker transcribes, cleans
    /// up and delivers it in turn. `ended` is why the microphone ended it,
    /// when it did, and `settings` are the ones read as it started. An
    /// error is why its note could not be written; the audio is kept.
    pub fn finish(
        &self,
        id: &str,
        duration_ms: u32,
        ended: Option<Ended>,
        settings: Result<Settings, String>,
    ) -> Result<(), String> {
        self.folder.begin(id, duration_ms)?;
        let job = Job {
            id: id.to_string(),
            duration_ms,
            ended,
            settings,
            again: false,
        };
        // A worker that has stopped leaves the note `transcribing`, which
        // the next launch marks interrupted.
        if self.work.send(Work::Recording(job)).is_err() {
            self.folder.done(id);
            log::warn!(
                "Whispering's worker has stopped; recording {id} waits for the next launch."
            );
        }
        Ok(())
    }

    /// Transcribe the saved recording `id` again, in turn after any
    /// recording before it, then clean up and copy its text; it is never
    /// pasted. `settings` are the ones read now. The list shows it transcribing
    /// meanwhile, and its note is left as it was until the try ends: then
    /// it says what the try came to, and one that made no new text keeps
    /// the text it had. A refusal (it has no audio) leaves no note to say
    /// it, and is said as any such failure is. One already being
    /// transcribed is left to it, so a second press never covers the
    /// first's result.
    pub fn again(&self, id: &str, settings: Result<Settings, String>) {
        let refused = match self.folder.begin_again(id) {
            Ok(None) => return,
            Ok(Some(duration_ms)) => {
                let job = Job {
                    id: id.to_string(),
                    duration_ms,
                    ended: None,
                    settings,
                    again: true,
                };
                if self.work.send(Work::Recording(job)).is_ok() {
                    return;
                }
                self.folder.done(id);
                "Whispering's worker has stopped.".to_string()
            }
            Err(message) => message,
        };
        self.folder.unrecorded(NotRecorded {
            name: NotRecordedName::NotTranscribedAgain,
            message: refused,
            ended: None,
        });
    }

    /// The text of the audio file at `path`, an absolute one, transcribed
    /// and cleaned up as a recording is, in turn after any recording before
    /// it. Empty when no speech was heard. It saves, copies and pastes
    /// nothing. `settings` are the ones read now.
    pub async fn text_of(
        &self,
        path: String,
        settings: Result<Settings, String>,
    ) -> Result<String, String> {
        let stopped = || "Whispering's worker has stopped.".to_string();
        let (reply, answer) = oneshot::channel();
        let file = Work::File {
            path,
            settings,
            reply,
        };
        self.work.send(file).map_err(|_| stopped())?;
        answer.await.map_err(|_| stopped())?
    }
}

/// The worker's hands in the app: the servers, the model here, the
/// clipboard, the paste keys, the main window and `settings.json`.
struct Desktop<R: Runtime> {
    app: AppHandle<R>,
    data: PathBuf,
}

impl<R: Runtime> Hands for Desktop<R> {
    fn transcribe(
        &self,
        source: AudioSource,
        with: Transcriber,
        language: Option<String>,
    ) -> impl Future<Output = Result<Transcript, Unheard>> + Send {
        let app = self.app.clone();
        async move {
            match with {
                // No timeout: a model running here cannot be stopped part way,
                // and the next recording waits for it.
                Transcriber::Local { model } => {
                    local::transcribe_local(app, source, model, language)
                        .await
                        .map_err(Unheard::from)
                }
                // The request has its own timeout (`servers::TIMEOUT`).
                Transcriber::Server { base_url, model } => {
                    servers::transcribe(app, source, base_url, model, language)
                        .await
                        .map_err(Unheard::from)
                }
            }
        }
    }

    fn clean(&self, settings: Settings, text: String) -> impl Future<Output = Cleanup> + Send {
        let app = self.app.clone();
        cleanup::clean_with(self.data.clone(), settings, text, move |base_url| {
            keys::read(&app, base_url)
        })
    }

    fn deliver(
        &self,
        text: &str,
        may_paste: bool,
    ) -> impl Future<Output = Result<Delivered, String>> + Send {
        let copied = self
            .app
            .clipboard()
            .write_text(text.to_string())
            .map_err(|error| format!("The clipboard refused the text: {error}"));
        // Nothing is pasted into Whispering's own window.
        let pasting = copied.is_ok()
            && may_paste
            && !self
                .app
                .get_webview_window(crate::WINDOW)
                .and_then(|window| window.is_focused().ok())
                .unwrap_or(false);
        async move {
            copied?;
            if !pasting {
                return Ok(Delivered::Copied);
            }
            Ok(match paste::paste().await {
                Ok(()) => Delivered::Pasted,
                Err(reason) => Delivered::NotPasted(reason),
            })
        }
    }

    fn settings(&self) -> Result<Settings, String> {
        Settings::read(&self.data)
    }
}

/// Start the worker for the app: it marks what the last session left
/// unfinished and deletes recordings older than the settings keep, off the
/// main thread, then takes recordings as they come.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> Result<Worker, String> {
    let emitter = app.clone();
    let folder = Arc::new(Folder::new(
        files::recordings_dir(app)?,
        Box::new(move |told| {
            let _ = match told {
                Told::Changed(id) => {
                    let id = id.map(str::to_string);
                    emitter.emit(RECORDINGS_CHANGED, RecordingChanged { id })
                }
                Told::Outcome(outcome) => emitter.emit(OUTCOME, outcome),
            };
        }),
    ));
    let (work, queue) = mpsc::unbounded_channel();
    let worker = Worker {
        folder: folder.clone(),
        work,
    };
    app.manage(worker.clone());
    let hands = Arc::new(Desktop {
        app: app.clone(),
        data: files::data_dir(app)?,
    });
    tauri::async_runtime::spawn(run(folder, hands, queue));
    Ok(worker)
}

/// The settings as they are now, or why they could not be read.
fn settings_now<R: Runtime>(app: &AppHandle<R>) -> Result<Settings, String> {
    Settings::read(&files::data_dir(app)?)
}

/// Run `work` on the folder off the async threads.
async fn on_folder<T: Send + 'static>(
    worker: &State<'_, Worker>,
    work: impl FnOnce(&Folder) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let folder = worker.folder.clone();
    files::blocking(move || work(&folder)).await
}

/// Transcribe the saved recording `id` again (`Worker::again`). It answers
/// nothing: what the try comes to, a refusal too, is the event `outcome`.
/// It cannot fail, so it takes the app, not borrowed state, which would
/// need a `Result`.
#[tauri::command]
#[specta::specta]
pub async fn recording_transcribe<R: Runtime>(app: AppHandle<R>, id: String) {
    let worker = app.state::<Worker>().inner().clone();
    let settings = settings_now(&app);
    let _ = tauri::async_runtime::spawn_blocking(move || worker.again(&id, settings)).await;
}

/// Every recording, oldest first, with its time, current status, text and
/// whether its audio is there.
#[tauri::command]
#[specta::specta]
pub async fn recordings_list(worker: State<'_, Worker>) -> Result<Vec<Listed>, String> {
    on_folder(&worker, |folder| folder.list()).await
}

/// Copy the newest recording's text, or say why there is none to copy.
#[tauri::command]
#[specta::specta]
pub async fn recording_copy_latest<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
) -> Result<(), String> {
    let latest = on_folder(&worker, |folder| Ok(folder.list()?.pop()))
        .await?
        .ok_or_else(|| "There is no recording yet.".to_string())?;
    if latest.text.is_empty() {
        return Err("The latest recording has no text.".to_string());
    }
    app.clipboard()
        .write_text(latest.text)
        .map_err(|error| error.to_string())
}

/// Replace the text of the recording `id` with a person's own. Only the
/// text changes. Refused while the recording is being transcribed, and for
/// one that was deleted.
#[tauri::command]
#[specta::specta]
pub async fn recording_edit(
    worker: State<'_, Worker>,
    id: String,
    text: String,
) -> Result<(), String> {
    on_folder(&worker, move |folder| folder.edit(&id, &text)).await
}

/// Delete the recording `id`, note and audio. One being transcribed is
/// cancelled: nothing of it goes out, and its note does not come back.
#[tauri::command]
#[specta::specta]
pub async fn recording_delete(worker: State<'_, Worker>, id: String) -> Result<(), String> {
    on_folder(&worker, move |folder| folder.delete(&id)).await
}

/// Delete every recording made more than `keep_days` days ago, note and
/// audio, but one still queued or being transcribed. Answers how many went.
#[tauri::command]
#[specta::specta]
pub async fn recordings_delete_older(
    worker: State<'_, Worker>,
    keep_days: u32,
) -> Result<u32, String> {
    let now = now_ms();
    let deleted = on_folder(&worker, move |folder| folder.delete_older(keep_days, now)).await?;
    Ok(deleted.len() as u32)
}

/// How many recordings `recordings_delete_older` would delete now, for the
/// question asked before it does.
#[tauri::command]
#[specta::specta]
pub async fn recordings_count_older(
    worker: State<'_, Worker>,
    keep_days: u32,
) -> Result<u32, String> {
    let now = now_ms();
    let count = on_folder(&worker, move |folder| folder.count_older(keep_days, now)).await?;
    Ok(count as u32)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::HashMap;
    use std::time::Duration;

    use super::*;

    const SAID: &str = "remind me to send the invoice b4 friday";
    const DAY: i64 = 86_400_000;
    /// A recording made long before any test runs, whatever the date.
    const ANCIENT: &str = "1970-01-02T00-00-00-000Z-ancient1";

    /// What the fake does when asked to transcribe one source.
    type Step = Arc<dyn Fn() -> Result<Transcript, Unheard> + Send + Sync>;

    /// The worker's hands, standing in for the servers, clipboard, window
    /// and settings file.
    #[derive(Default)]
    pub(crate) struct Fake {
        /// What each recording or file is heard as; `SAID` by default.
        heard: Mutex<HashMap<String, Step>>,
        /// How long each transcription takes.
        slow: Mutex<HashMap<String, Duration>>,
        /// What cleanup answers; skipped by default.
        cleaned: Mutex<Option<Box<dyn Fn() -> Cleanup + Send + Sync>>>,
        /// What delivery answers; copied by default.
        pub(crate) delivers: Mutex<Option<Result<Delivered, String>>>,
        /// What `settings.json` holds now; the defaults by default.
        settings: Mutex<Option<Settings>>,
        /// What happened, in order.
        log: Arc<Mutex<Vec<String>>>,
    }

    impl Fake {
        pub(crate) fn hear(
            &self,
            source: &str,
            step: impl Fn() -> Result<Transcript, Unheard> + Send + Sync + 'static,
        ) {
            self.heard
                .lock()
                .unwrap()
                .insert(source.to_string(), Arc::new(step));
        }

        fn log(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }

        /// What was done, without the change events.
        pub(crate) fn steps(&self) -> Vec<String> {
            self.log()
                .into_iter()
                .filter(|entry| !entry.starts_with("changed"))
                .collect()
        }

        fn delivered_nothing(&self) -> bool {
            !self.log().iter().any(|entry| entry.starts_with("deliver"))
        }

        fn note(&self, entry: String) {
            self.log.lock().unwrap().push(entry);
        }
    }

    fn said(text: &str) -> Result<Transcript, Unheard> {
        Ok(Transcript {
            original: text.to_string(),
            text: text.to_string(),
        })
    }

    impl Hands for Fake {
        fn transcribe(
            &self,
            source: AudioSource,
            _with: Transcriber,
            _language: Option<String>,
        ) -> impl Future<Output = Result<Transcript, Unheard>> + Send {
            let key = match source {
                AudioSource::Recording { id } => id,
                AudioSource::File { path } => path,
            };
            self.note(format!("transcribe {key}"));
            let slow = self.slow.lock().unwrap().get(&key).copied();
            // Taken out of the lock first, so a step that panics poisons nothing.
            let step = self.heard.lock().unwrap().get(&key).cloned();
            let heard = step.map_or_else(|| said(SAID), |step| step());
            async move {
                if let Some(slow) = slow {
                    tokio::time::sleep(slow).await;
                }
                heard
            }
        }

        fn clean(
            &self,
            _settings: Settings,
            _text: String,
        ) -> impl Future<Output = Cleanup> + Send {
            let cleaned = self
                .cleaned
                .lock()
                .unwrap()
                .as_ref()
                .map_or(Cleanup::Skipped, |clean| clean());
            async move { cleaned }
        }

        fn deliver(
            &self,
            text: &str,
            may_paste: bool,
        ) -> impl Future<Output = Result<Delivered, String>> + Send {
            let went = self
                .delivers
                .lock()
                .unwrap()
                .clone()
                .unwrap_or(Ok(Delivered::Copied));
            if went.is_ok() {
                let pasting = if may_paste { ", may paste" } else { "" };
                self.note(format!("deliver {text}{pasting}"));
            }
            async move { went }
        }

        fn settings(&self) -> Result<Settings, String> {
            Ok(self.settings.lock().unwrap().clone().unwrap_or_default())
        }
    }

    /// A folder in a fresh temporary directory, with the hands.
    struct World {
        _dir: tempfile::TempDir,
        folder: Arc<Folder>,
        hands: Arc<Fake>,
        /// Every outcome the windows were told, in order.
        outcomes: Arc<Mutex<Vec<Option<Outcome>>>>,
    }

    fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let hands = Arc::new(Fake::default());
        let log = hands.log.clone();
        let outcomes = Arc::new(Mutex::new(Vec::new()));
        let told = outcomes.clone();
        World {
            folder: Arc::new(Folder::new(
                dir.path().to_path_buf(),
                Box::new(move |said| match said {
                    Told::Changed(id) => {
                        let entry = format!("changed {}", id.unwrap_or("by retention"));
                        log.lock().unwrap().push(entry);
                    }
                    Told::Outcome(outcome) => told.lock().unwrap().push(outcome.cloned()),
                }),
            )),
            _dir: dir,
            hands,
            outcomes,
        }
    }

    /// The recording `id` as an outcome says it.
    fn outcome(id: &str, recording: Recording) -> Option<Outcome> {
        let id = id.to_string();
        Some(Outcome::Recording { id, recording })
    }

    impl World {
        fn dir(&self) -> &std::path::Path {
            &self.folder.dir
        }

        fn files(&self) -> usize {
            std::fs::read_dir(self.dir()).unwrap().count()
        }

        /// A recording `id` with audio, its note written as `begin` writes it.
        fn recorded(&self, id: &str) -> Job {
            std::fs::write(self.dir().join(format!("{id}.webm")), "audio").unwrap();
            self.folder.begin(id, 4200).unwrap();
            job(id, Settings::default())
        }

        /// The note of `id`, as the folder holds it.
        fn note(&self, id: &str) -> Option<(Recording, String)> {
            recordings::read(self.dir(), &[id.to_string()])
                .unwrap()
                .pop()
                .map(|note| (note.recording, note.text))
        }

        /// Run the worker over `work` until it is all done.
        fn run(&self, work: Vec<Work>) {
            let (send, queue) = mpsc::unbounded_channel();
            for next in work {
                send.send(next).unwrap();
            }
            drop(send);
            tauri::async_runtime::block_on(run(self.folder.clone(), self.hands.clone(), queue));
        }

        fn finish(&self, job: Job) {
            self.run(vec![Work::Recording(job)]);
        }

        /// Every outcome the windows were told so far, forgotten once read.
        fn told(&self) -> Vec<Option<Outcome>> {
            std::mem::take(&mut *self.outcomes.lock().unwrap())
        }

        fn file_text(&self, path: &str, settings: Settings) -> Result<String, String> {
            let (reply, answer) = oneshot::channel();
            self.run(vec![Work::File {
                path: path.into(),
                settings: Ok(settings),
                reply,
            }]);
            answer.blocking_recv().unwrap()
        }
    }

    fn job(id: &str, settings: Settings) -> Job {
        Job {
            id: id.to_string(),
            duration_ms: 4200,
            ended: None,
            settings: Ok(settings),
            again: false,
        }
    }

    fn copied(
        original: Option<&str>,
        problem: Option<CopiedProblem>,
        reason: Option<&str>,
    ) -> Recording {
        Recording::Copied {
            duration_ms: 4200,
            original: original.map(String::from),
            problem,
            reason: reason.map(String::from),
        }
    }

    fn unsaid() -> Recording {
        Recording::Copied {
            duration_ms: 0,
            original: None,
            problem: None,
            reason: None,
        }
    }

    fn pasting() -> Settings {
        Settings {
            output_paste: true,
            ..Settings::default()
        }
    }

    fn no_transcriber() -> Settings {
        Settings {
            transcription_provider: crate::settings::Provider::Server,
            ..Settings::default()
        }
    }

    fn keeping_a_week() -> Settings {
        Settings {
            recordings_keep_days: std::num::NonZeroU32::new(7),
            ..Settings::default()
        }
    }

    #[test]
    fn a_new_recording_is_transcribed_delivered_and_its_note_says_so() {
        let world = world();
        *world.hands.delivers.lock().unwrap() = Some(Ok(Delivered::Pasted));
        let mut job = world.recorded("a");
        job.settings = Ok(pasting());
        assert_eq!(
            world.note("a"),
            Some((Recording::Transcribing { duration_ms: 4200 }, String::new()))
        );

        world.finish(job);
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Pasted {
                    duration_ms: 4200,
                    original: None,
                    problem: None,
                    reason: None
                },
                SAID.to_string()
            ))
        );
        assert_eq!(
            world.hands.log(),
            [
                "changed a",
                "transcribe a",
                "changed a",
                &format!("deliver {SAID}, may paste"),
                "changed a",
                "changed a"
            ]
        );
        // Done with: an edit is allowed again.
        world.folder.edit("a", "typed by hand").unwrap();
    }

    #[test]
    fn a_paste_that_cannot_land_leaves_the_text_copied_and_says_why() {
        let world = world();
        *world.hands.delivers.lock().unwrap() = Some(Ok(Delivered::NotPasted(
            "macOS has not allowed pasting.".into(),
        )));
        world.finish(world.recorded("a"));
        assert_eq!(
            world.note("a").unwrap().0,
            copied(
                None,
                Some(CopiedProblem::NotPasted),
                Some("macOS has not allowed pasting.")
            )
        );
    }

    #[test]
    fn recordings_are_finished_one_at_a_time_oldest_first() {
        let world = world();
        // The first is slow to transcribe and the second quick: the second
        // still waits its turn, and its text never reaches the clipboard first.
        world
            .hands
            .slow
            .lock()
            .unwrap()
            .insert("a".into(), Duration::from_millis(150));
        world.hands.hear("a", || said("the long one"));
        world.hands.hear("b", || said("the short one"));
        let (first, second) = (world.recorded("a"), world.recorded("b"));
        world.run(vec![Work::Recording(first), Work::Recording(second)]);
        assert_eq!(
            world.hands.steps(),
            [
                "transcribe a",
                "deliver the long one",
                "transcribe b",
                "deliver the short one"
            ]
        );
    }

    #[test]
    fn server_and_local_errors_name_what_settings_can_repair() {
        use crate::local::LocalError;
        use crate::servers::ServerError;
        let message = || "said".to_string();
        let problem = |unheard: Unheard| unheard.problem;
        assert_eq!(
            problem(ServerError::Unauthorized { message: message() }.into()),
            FailedProblem::NoKey
        );
        assert_eq!(
            problem(ServerError::Unreachable { message: message() }.into()),
            FailedProblem::NotTranscribed
        );
        assert_eq!(
            problem(LocalError::ModelMissing { message: message() }.into()),
            FailedProblem::NoModel
        );
        assert_eq!(
            Unheard::from(LocalError::Failed { message: message() }),
            Unheard {
                problem: FailedProblem::NotTranscribed,
                message: message()
            }
        );
    }

    #[test]
    fn deleting_a_recording_while_it_is_transcribed_cancels_it() {
        let world = world();
        let folder = world.folder.clone();
        world.hands.hear("a", move || {
            folder.delete("a").unwrap();
            said(SAID)
        });
        world.finish(world.recorded("a"));
        assert_eq!(world.files(), 0);
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn deleting_a_recording_while_it_is_cleaned_up_cancels_it() {
        let world = world();
        let folder = world.folder.clone();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(move || {
            folder.delete("a").unwrap();
            Cleanup::Cleaned {
                text: "Remind me to send the invoice before Friday.".into(),
            }
        }));
        world.finish(world.recorded("a"));
        assert_eq!(world.files(), 0);
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn a_recording_deleted_while_it_waits_its_turn_is_never_written_back() {
        let world = world();
        let job = world.recorded("a");
        world.folder.delete("a").unwrap();
        world.finish(job);
        assert_eq!(world.files(), 0);
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn the_note_says_cleaning_while_cleanup_runs_then_the_cleaned_text_with_the_original() {
        let world = world();
        let folder = world.folder.clone();
        let seen = Arc::new(Mutex::new(None));
        let seeing = seen.clone();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(move || {
            *seeing.lock().unwrap() = folder.list().unwrap().pop();
            Cleanup::Cleaned {
                text: "Remind me to send the invoice before Friday.".into(),
            }
        }));
        let mut job = world.recorded("a");
        job.settings = Ok(Settings {
            cleanup_enabled: true,
            cleanup_model: "llama".into(),
            cleanup_base_url: "http://localhost:1/v1".into(),
            ..Settings::default()
        });
        world.finish(job);
        let during = seen.lock().unwrap().clone().unwrap();
        assert_eq!(
            (during.note, during.text.as_str()),
            (Some(Recording::Cleaning { duration_ms: 4200 }), SAID)
        );
        assert_eq!(
            world.note("a"),
            Some((
                copied(Some(SAID), None, None),
                "Remind me to send the invoice before Friday.".into()
            ))
        );
    }

    #[test]
    fn text_cleanup_could_not_clean_goes_out_as_transcribed_and_says_why() {
        let world = world();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(|| Cleanup::NotCleaned {
            reason: "Cleanup answered like a chat.".into(),
        }));
        world.finish(world.recorded("a"));
        assert_eq!(
            world.note("a"),
            Some((
                copied(
                    None,
                    Some(CopiedProblem::NotCleaned),
                    Some("Cleanup answered like a chat.")
                ),
                SAID.into()
            ))
        );
    }

    #[test]
    fn a_recording_the_microphone_ended_with_nothing_said_is_kept_for_that_reason() {
        let world = world();
        world.hands.hear("b", || said(""));
        let mut job = world.recorded("b");
        job.ended = Some(Ended::DiskFull);
        world.finish(job);
        assert_eq!(
            world.note("b").unwrap().0,
            Recording::Kept {
                duration_ms: 4200,
                problem: KeptProblem::DiskFull,
                reason: None
            }
        );
    }

    #[test]
    fn the_first_problem_wins_the_microphone_then_cleanup_then_the_paste() {
        let refused = || Delivered::NotPasted("No Accessibility.".to_string());
        assert_eq!(
            delivered(
                1,
                Some(Ended::MicrophoneStopped),
                "a",
                "a",
                Some("slow".into()),
                refused()
            ),
            Recording::Copied {
                duration_ms: 1,
                original: None,
                problem: Some(CopiedProblem::MicrophoneStopped),
                reason: None
            }
        );
        assert_eq!(
            delivered(1, None, "a", "A.", Some("slow".into()), refused()),
            Recording::Copied {
                duration_ms: 1,
                original: Some("a".into()),
                problem: Some(CopiedProblem::NotCleaned),
                reason: Some("slow".into())
            }
        );
        assert_eq!(
            delivered(1, None, "a", "a", None, refused()),
            Recording::Copied {
                duration_ms: 1,
                original: None,
                problem: Some(CopiedProblem::NotPasted),
                reason: Some("No Accessibility.".into())
            }
        );
        assert_eq!(
            delivered(1, None, "a", "a", Some("slow".into()), Delivered::Pasted),
            Recording::Pasted {
                duration_ms: 1,
                original: None,
                problem: Some(PastedProblem::NotCleaned),
                reason: Some("slow".into())
            }
        );
    }

    #[test]
    fn with_nothing_to_transcribe_with_or_nothing_said_the_audio_is_kept() {
        let world = world();
        let mut job = world.recorded("a");
        job.settings = Ok(no_transcriber());
        world.finish(job);
        assert_eq!(
            world.note("a").unwrap().0,
            Recording::Kept {
                duration_ms: 4200,
                problem: KeptProblem::NoTranscriber,
                reason: None
            }
        );
        world.hands.hear("b", || said(""));
        world.finish(world.recorded("b"));
        assert_eq!(
            world.note("b").unwrap().0,
            Recording::Kept {
                duration_ms: 4200,
                problem: KeptProblem::NoSpeech,
                reason: None
            }
        );
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn settings_that_cannot_be_read_transcribe_nothing_and_the_note_says_why() {
        let world = world();
        let unreadable = "settings.json could not be read: it is not a JSON object";
        let mut job = world.recorded("a");
        job.settings = Err(unreadable.into());
        world.finish(job);
        assert_eq!(
            world.note("a").unwrap().0,
            Recording::Failed {
                duration_ms: 4200,
                problem: FailedProblem::NotTranscribed,
                reason: unreadable.into()
            }
        );
        let (reply, answer) = oneshot::channel();
        world.run(vec![Work::File {
            path: "/tmp/talk.m4a".into(),
            settings: Err(unreadable.into()),
            reply,
        }]);
        assert_eq!(answer.blocking_recv().unwrap(), Err(unreadable.into()));
        assert_eq!(world.hands.steps(), Vec::<String>::new());
    }

    #[test]
    fn text_the_clipboard_refuses_is_kept_in_the_note() {
        let world = world();
        *world.hands.delivers.lock().unwrap() = Some(Err("The clipboard is busy".into()));
        world.finish(world.recorded("a"));
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Failed {
                    duration_ms: 4200,
                    problem: FailedProblem::NotCopied,
                    reason: "The clipboard is busy".into()
                },
                SAID.into()
            ))
        );
    }

    #[test]
    fn a_step_that_panics_never_leaves_the_note_unfinished() {
        let world = world();
        world.hands.hear("a", || panic!("the model crashed"));
        world.finish(world.recorded("a"));
        let (recording, _) = world.note("a").unwrap();
        assert!(
            matches!(&recording, Recording::Failed { problem: FailedProblem::NotTranscribed, reason, .. } if reason.starts_with("Transcription stopped")),
            "{recording:?}"
        );
        // The id is let go of: the recording can be edited again.
        world.folder.edit("a", "typed").unwrap();
    }

    #[test]
    fn a_file_that_panics_answers_so_and_the_worker_goes_on() {
        let world = world();
        world
            .hands
            .hear("/tmp/broken.wav", || panic!("the decoder crashed"));
        let (first, first_text) = oneshot::channel();
        let (second, second_text) = oneshot::channel();
        world.run(vec![
            Work::File {
                path: "/tmp/broken.wav".into(),
                settings: Ok(Settings::default()),
                reply: first,
            },
            Work::File {
                path: "/tmp/talk.m4a".into(),
                settings: Ok(Settings::default()),
                reply: second,
            },
        ]);
        let broken = first_text.blocking_recv().unwrap().unwrap_err();
        assert!(broken.starts_with("Transcription stopped"), "{broken}");
        assert_eq!(second_text.blocking_recv().unwrap(), Ok(SAID.into()));
    }

    /// A saved recording `id` with audio and a note that says `recording`
    /// with `text`, handed to the worker again.
    fn again(world: &World, id: &str, recording: &Recording, text: &str) -> Job {
        std::fs::write(world.dir().join(format!("{id}.webm")), "audio").unwrap();
        recordings::write(world.dir(), id, recording, text).unwrap();
        let duration_ms = world.folder.begin_again(id).unwrap();
        assert_eq!(duration_ms, Some(recording.duration_ms()));
        Job {
            again: true,
            ..job(id, pasting())
        }
    }

    #[test]
    fn transcribing_again_leaves_the_note_alone_until_the_try_ends() {
        let world = world();
        let old = copied(
            Some("helo"),
            Some(CopiedProblem::NotPasted),
            Some("No Accessibility."),
        );
        let job = again(&world, "a", &old, "the old text");
        // The list shows the retry while the note still holds the previous result.
        assert_eq!(world.note("a"), Some((old.clone(), "the old text".into())));
        let transcribing = Recording::Transcribing { duration_ms: 4200 };
        let listed = world.folder.list().unwrap().remove(0);
        assert_eq!(listed.note, Some(transcribing.clone()));
        assert_eq!(listed.text, "the old text");
        // A recording being worked on is neither edited nor queued twice.
        assert!(world.folder.edit("a", "typed").is_err());
        assert_eq!(world.folder.begin_again("a"), Ok(None));
        // The pill shows the retry too.
        assert_eq!(world.told(), [outcome("a", transcribing)]);

        world.finish(job);
        assert_eq!(world.told(), [outcome("a", copied(None, None, None))]);
        // Copied, never pasted, though paste is on.
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
        assert_eq!(
            world.hands.steps(),
            ["transcribe a", &format!("deliver {SAID}")]
        );
        assert!(!world.folder.list().unwrap()[0].note.as_ref().unwrap().is_busy());
    }

    #[test]
    fn a_failed_retry_is_written_to_its_note_which_keeps_its_text() {
        let world = world();
        let old = copied(
            Some("helo"),
            Some(CopiedProblem::NotPasted),
            Some("No Accessibility."),
        );
        world.hands.hear("a", || {
            Err(Unheard {
                problem: FailedProblem::NotTranscribed,
                message: "The server answered 500: overloaded".into(),
            })
        });
        let job = again(&world, "a", &old, "hello");
        let failed = Recording::Failed {
            duration_ms: 4200,
            problem: FailedProblem::NotTranscribed,
            reason: "The server answered 500: overloaded".into(),
        };
        world.told();
        world.finish(job);
        // The note says the failure, and the outcome is what the note says.
        assert_eq!(world.note("a"), Some((failed.clone(), "hello".into())));
        assert_eq!(world.told(), [outcome("a", failed)]);

        // A panic is a failure too.
        world.hands.hear("a", || panic!("the model crashed"));
        let job = again(&world, "a", &old, "hello");
        world.finish(job);
        let (stopped, text) = world.note("a").unwrap();
        assert!(matches!(
            &stopped,
            Recording::Failed { problem: FailedProblem::NotTranscribed, reason, .. }
                if reason.starts_with("Transcription stopped")
        ));
        assert_eq!(text, "hello");
        assert_eq!(world.told().pop(), Some(outcome("a", stopped)));
        assert!(world.hands.delivered_nothing());
        assert!(!world.folder.list().unwrap()[0].note.as_ref().unwrap().is_busy());
    }

    /// The pill follows the latest press alone, so the note is the one
    /// place an earlier retry's failure can be read.
    #[test]
    fn a_retry_that_fails_after_a_newer_recording_is_the_latest_is_still_failed_in_its_note() {
        let world = world();
        world.hands.hear("a", || {
            Err(Unheard {
                problem: FailedProblem::NotTranscribed,
                message: "The server answered 500: overloaded".into(),
            })
        });
        let retry = again(&world, "a", &copied(None, None, None), "hello");
        // A new recording stops while the retry waits its turn.
        let newer = world.recorded("b");
        world.told();
        world.finish(retry);
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Failed {
                    duration_ms: 4200,
                    problem: FailedProblem::NotTranscribed,
                    reason: "The server answered 500: overloaded".into(),
                },
                "hello".into()
            ))
        );
        // Nothing is said over the newer recording.
        assert_eq!(world.told(), []);
        world.finish(newer);
        assert_eq!(
            world.told().pop(),
            Some(outcome("b", copied(None, None, None)))
        );
    }

    #[test]
    fn a_retry_with_nothing_heard_or_nothing_to_hear_with_says_so_in_its_note_and_keeps_the_text() {
        let world = world();
        let old = Recording::Pasted {
            duration_ms: 4200,
            original: None,
            problem: None,
            reason: None,
        };
        let kept = |problem| Recording::Kept {
            duration_ms: 4200,
            problem,
            reason: None,
        };
        // Each try ends in the note, with the text it had, and as the outcome.
        let ended = |recording: Recording| {
            assert_eq!(world.note("a"), Some((recording.clone(), "hello".into())));
            assert_eq!(world.told().pop(), Some(outcome("a", recording)));
        };

        world.hands.hear("a", || said(""));
        let job = again(&world, "a", &old, "hello");
        world.finish(job);
        ended(kept(KeptProblem::NoSpeech));

        let mut job = again(&world, "a", &old, "hello");
        job.settings = Ok(no_transcriber());
        world.finish(job);
        ended(kept(KeptProblem::NoTranscriber));

        let mut job = again(&world, "a", &old, "hello");
        job.settings = Err("settings.json could not be read".into());
        world.finish(job);
        ended(Recording::Failed {
            duration_ms: 4200,
            problem: FailedProblem::NotTranscribed,
            reason: "settings.json could not be read".into(),
        });

        assert!(world.hands.delivered_nothing());
        assert!(!world.folder.list().unwrap()[0].note.as_ref().unwrap().is_busy());
    }

    #[test]
    fn a_recording_a_quit_left_unfinished_says_interrupted_at_the_next_launch_and_can_be_transcribed_then(
    ) {
        let world = world();
        // The last session took the recording and quit before it was done.
        world.recorded("a");
        // The next session: the same files, and nothing in flight.
        let relaunched = Arc::new(Folder::new(world.dir().to_path_buf(), Box::new(|_| {})));
        let launch = |work: Vec<Work>| {
            let (send, queue) = mpsc::unbounded_channel();
            for next in work {
                send.send(next).unwrap();
            }
            drop(send);
            tauri::async_runtime::block_on(run(relaunched.clone(), world.hands.clone(), queue));
        };

        launch(vec![]);
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Kept {
                    duration_ms: 4200,
                    problem: KeptProblem::Interrupted,
                    reason: None
                },
                String::new()
            ))
        );
        assert_eq!(world.hands.steps(), Vec::<String>::new());
        let listed = relaunched.list().unwrap();
        assert!(listed[0].audio && !listed[0].note.as_ref().unwrap().is_busy());

        // Transcribe, pressed in the reading pane.
        assert_eq!(relaunched.begin_again("a"), Ok(Some(4200)));
        launch(vec![Work::Recording(Job {
            again: true,
            ..job("a", pasting())
        })]);
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
    }

    #[test]
    fn a_retry_deleted_while_it_is_transcribed_is_never_cleaned_up() {
        let world = world();
        let folder = world.folder.clone();
        world.hands.hear("a", move || {
            folder.delete("a").unwrap();
            said(SAID)
        });
        let log = world.hands.log.clone();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(move || {
            log.lock().unwrap().push("clean".into());
            Cleanup::Skipped
        }));
        let job = again(&world, "a", &copied(None, None, None), "the old text");
        world.finish(job);
        assert_eq!(world.hands.steps(), ["transcribe a"]);
        assert_eq!(world.files(), 0);
    }

    #[test]
    fn audio_with_no_note_can_be_transcribed_and_a_recording_without_audio_cannot() {
        let world = world();
        std::fs::write(world.dir().join("a.webm"), "audio").unwrap();
        assert_eq!(world.folder.begin_again("a"), Ok(Some(0)));
        world.finish(Job {
            duration_ms: 0,
            again: true,
            ..job("a", Settings::default())
        });
        assert_eq!(world.note("a"), Some((unsaid(), SAID.into())));
        recordings::write(world.dir(), "b", &copied(None, None, None), "text").unwrap();
        assert!(world.folder.begin_again("b").is_err());
        assert!(world.folder.begin_again("../a").is_err());
    }

    #[test]
    fn an_edit_waits_until_the_recording_is_finished_and_changes_only_the_text() {
        let world = world();
        let job = world.recorded("a");
        assert!(world.folder.edit("a", "typed").is_err());
        world.finish(job);
        world.folder.edit("a", "typed by hand").unwrap();
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), "typed by hand".into()))
        );
        // Audio with no note gets one, which says nothing else.
        std::fs::write(world.dir().join("b.webm"), "audio").unwrap();
        world.folder.edit("b", "typed").unwrap();
        assert_eq!(world.note("b"), Some((unsaid(), "typed".into())));
    }

    #[test]
    fn an_edit_after_a_delete_does_not_bring_the_recording_back() {
        let world = world();
        world.finish(world.recorded("a"));
        world.folder.delete("a").unwrap();
        assert!(world.folder.edit("a", "typed").is_err());
        assert_eq!(world.files(), 0);
    }

    #[test]
    fn edits_and_deletes_say_which_recording_changed() {
        let world = world();
        world.finish(world.recorded("a"));
        world.hands.log.lock().unwrap().clear();
        world.folder.edit("a", "typed").unwrap();
        world.folder.delete("a").unwrap();
        assert_eq!(world.hands.log(), ["changed a", "changed a"]);
    }

    #[test]
    fn retention_never_deletes_a_recording_still_queued_or_in_progress() {
        let world = world();
        let queued = format!("{ANCIENT}-queued");
        let done = format!("{ANCIENT}-done");
        world.recorded(&queued);
        recordings::write(world.dir(), &done, &copied(None, None, None), "old").unwrap();
        recordings::write(world.dir(), "sample", &copied(None, None, None), "no time").unwrap();

        let now = 10 * DAY;
        world.hands.log.lock().unwrap().clear();
        // The count asked first is of what goes: not the queued one.
        assert_eq!(world.folder.count_older(7, now), Ok(1));
        assert_eq!(world.folder.delete_older(7, now).unwrap(), [done]);
        assert_eq!(world.folder.count_older(7, now), Ok(0));
        assert_eq!(world.folder.delete_older(7, now).unwrap(), [""; 0]);
        // One event for the sweep, and none for a sweep that deleted nothing.
        assert_eq!(world.hands.log(), ["changed by retention"]);
        let left: Vec<String> = world
            .folder
            .list()
            .unwrap()
            .into_iter()
            .map(|listed| listed.id)
            .collect();
        assert_eq!(left, [queued.clone(), "sample".to_string()]);

        world.folder.done(&queued);
        assert_eq!(world.folder.delete_older(7, now).unwrap(), [queued]);
        assert!(world.folder.count_older(0, now).is_err());
        assert!(world.folder.delete_older(0, now).is_err());
    }

    #[test]
    fn retention_after_a_recording_reads_the_settings_as_they_are_now() {
        let world = world();
        recordings::write(world.dir(), ANCIENT, &copied(None, None, None), "old").unwrap();
        // Handed over while a week was kept; "Forever" was chosen since.
        let mut job = world.recorded("a");
        job.settings = Ok(keeping_a_week());
        world.finish(job);
        assert!(world.note(ANCIENT).is_some());

        // And the other way about.
        let job = world.recorded("b");
        *world.hands.settings.lock().unwrap() = Some(keeping_a_week());
        world.finish(job);
        assert_eq!(world.note(ANCIENT), None);
        assert!(world.note("a").is_some() && world.note("b").is_some());
    }

    #[test]
    fn at_launch_unfinished_notes_are_marked_interrupted_old_ones_deleted_and_nothing_transcribed()
    {
        let world = world();
        recordings::write(
            world.dir(),
            "a",
            &Recording::Transcribing { duration_ms: 900 },
            "",
        )
        .unwrap();
        recordings::write(
            world.dir(),
            "b",
            &Recording::Cleaning { duration_ms: 1200 },
            "the text before cleanup",
        )
        .unwrap();
        recordings::write(world.dir(), "c", &copied(None, None, None), "done").unwrap();
        std::fs::write(world.dir().join("d.webm"), "audio with no note").unwrap();
        recordings::write(world.dir(), ANCIENT, &copied(None, None, None), "old").unwrap();
        *world.hands.settings.lock().unwrap() = Some(keeping_a_week());
        // Handed over by this session before the launch reached it.
        world.folder.begin("e", 300).unwrap();
        world.hands.log.lock().unwrap().clear();

        world.run(vec![]);
        let interrupted = |duration_ms| Recording::Kept {
            duration_ms,
            problem: KeptProblem::Interrupted,
            reason: None,
        };
        assert_eq!(world.note("a"), Some((interrupted(900), String::new())));
        assert_eq!(
            world.note("b"),
            Some((interrupted(1200), "the text before cleanup".into()))
        );
        assert_eq!(
            world.note("c"),
            Some((copied(None, None, None), "done".into()))
        );
        assert_eq!(world.note("d"), None);
        assert!(world.dir().join("d.webm").exists());
        assert_eq!(world.note(ANCIENT), None);
        assert_eq!(
            world.note("e").unwrap().0,
            Recording::Transcribing { duration_ms: 300 }
        );
        assert_eq!(
            world.hands.log(),
            ["changed a", "changed b", "changed by retention"]
        );
    }

    /// The pill shows the latest press, so an earlier recording that
    /// finishes later says nothing over a newer one, or over a newer
    /// press's failure. Nothing said is kept to say again.
    #[test]
    fn only_the_latest_press_is_an_outcome_and_each_step_is_said_once() {
        let world = world();
        let transcribing = || Recording::Transcribing { duration_ms: 4200 };
        let first = world.recorded("a");
        assert_eq!(world.told(), [outcome("a", transcribing())]);
        // The next press left no recording.
        let failure = NotRecorded {
            name: NotRecordedName::NotStarted,
            message: "Microphone access is off".into(),
            ended: None,
        };
        world.folder.unrecorded(failure.clone());
        world.finish(first);
        assert_eq!(world.told(), [Some(Outcome::Failed { failure })]);
        assert_eq!(world.note("a").unwrap().0, copied(None, None, None));

        // Two recordings wait: the newer is the latest from the moment it stops.
        let (second, third) = (world.recorded("b"), world.recorded("c"));
        world.run(vec![Work::Recording(second), Work::Recording(third)]);
        assert_eq!(
            world.told(),
            [
                outcome("b", transcribing()),
                outcome("c", transcribing()),
                outcome("c", copied(None, None, None)),
            ]
        );

        // Deleting an older recording says nothing; deleting the latest
        // leaves nothing to say, and only once.
        world.folder.delete("b").unwrap();
        assert_eq!(world.told(), []);
        world.folder.delete("c").unwrap();
        world.folder.delete("c").unwrap();
        assert_eq!(world.told(), [None]);
    }

    #[test]
    fn a_new_take_clears_the_last_outcome_unless_its_recording_is_still_with_the_worker() {
        let world = world();
        let job = world.recorded("a");
        world.told();
        // The next take starts while the worker has the last one: it stays
        // the latest, and goes on saying what becomes of it.
        world.folder.record("b");
        assert_eq!(world.told(), []);
        world.folder.discard("b").unwrap();
        world.finish(job);
        assert_eq!(
            world.told().pop(),
            Some(outcome("a", copied(None, None, None)))
        );
        // Finished: the next take clears it, as it clears a failure.
        world.folder.record("c");
        assert_eq!(world.told(), [None]);
        world.folder.unrecorded(NotRecorded {
            name: NotRecordedName::NotStarted,
            message: "Microphone access is off".into(),
            ended: None,
        });
        world.told();
        world.folder.record("d");
        assert_eq!(world.told(), [None]);
    }

    #[test]
    fn a_refused_retry_is_said_as_a_failure_and_a_second_press_of_transcribe_changes_nothing() {
        let world = world();
        let (work, mut queue) = mpsc::unbounded_channel();
        let worker = Worker {
            folder: world.folder.clone(),
            work,
        };
        // A note with no audio.
        recordings::write(world.dir(), "b", &copied(None, None, None), "hello").unwrap();
        worker.again("b", Ok(Settings::default()));
        let failure = NotRecorded {
            name: NotRecordedName::NotTranscribedAgain,
            message: "This recording has no audio to transcribe.".into(),
            ended: None,
        };
        assert_eq!(world.told(), [Some(Outcome::Failed { failure })]);
        assert!(queue.try_recv().is_err());

        std::fs::write(world.dir().join("a.webm"), "audio").unwrap();
        worker.again("a", Ok(Settings::default()));
        // Pressed again before the first is done: left to it, and not said.
        worker.again("a", Ok(Settings::default()));
        let transcribing = Recording::Transcribing { duration_ms: 0 };
        assert_eq!(world.told(), [outcome("a", transcribing)]);
        assert!(matches!(
            queue.try_recv(),
            Ok(Work::Recording(job)) if job.again && job.id == "a"
        ));
        assert!(queue.try_recv().is_err(), "queued once");
    }

    #[test]
    fn a_files_text_is_transcribed_and_cleaned_and_goes_nowhere() {
        let world = world();
        let defaults = Settings::default;
        assert_eq!(
            world.file_text("/tmp/talk.m4a", defaults()),
            Ok(SAID.into())
        );
        world.hands.hear("/tmp/silence.wav", || said(""));
        assert_eq!(
            world.file_text("/tmp/silence.wav", defaults()),
            Ok(String::new())
        );
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(|| Cleanup::Cleaned {
            text: "Cleaned.".into(),
        }));
        assert_eq!(
            world.file_text("/tmp/talk.m4a", defaults()),
            Ok("Cleaned.".into())
        );
        assert_eq!(
            world.file_text("/tmp/talk.m4a", no_transcriber()),
            Err("No transcription server is set.".into())
        );
        assert!(world.hands.delivered_nothing());
        assert_eq!(world.files(), 0);
    }
}
