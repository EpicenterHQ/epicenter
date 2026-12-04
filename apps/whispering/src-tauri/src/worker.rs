//! The worker: finishes recordings one at a time, oldest first. A recording
//! the page has stopped is handed here (`recording_finish`), and from then on
//! Rust does everything: the note says `transcribing`, the audio is
//! transcribed with the dictionary's hints and replacements, the note says
//! `cleaning` while cleanup runs, the text goes to the clipboard and is
//! pasted when that is asked for and allowed, and the note says what became
//! of it. Each write to a note emits `recordings-changed` with the
//! recording's id and nothing else; a screen reads the note.
//!
//! One channel is the queue, and one task takes from it, so recordings are
//! finished in the order they were handed over without any ordering code.
//! The settings are read when a recording is handed over, and cleanup uses
//! those same settings.
//!
//! `Folder` is the one owner of `recordings/`: every write, delete, edit and
//! the retention sweep take its lock, which also guards the ids being worked
//! on. So deleting a recording cancels it (the worker's writes refuse a note
//! that is gone, and nothing goes out for one), an edit waits until the
//! recording is finished, and retention never deletes one still queued or
//! in progress.

use std::collections::BTreeSet;
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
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

/// Which recording changed: its id alone. A screen reads the note itself.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RecordingChanged {
    pub id: String,
}

/// Why the microphone ended a recording on its own. It outranks every
/// problem after it, so the note says it whatever came next.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
pub enum Ended {
    MicrophoneDisconnected,
    MicrophoneAccessOff,
    MicrophoneStopped,
    DiskFull,
}

impl Ended {
    fn pasted(self) -> PastedProblem {
        match self {
            Self::MicrophoneDisconnected => PastedProblem::MicrophoneDisconnected,
            Self::MicrophoneAccessOff => PastedProblem::MicrophoneAccessOff,
            Self::MicrophoneStopped => PastedProblem::MicrophoneStopped,
            Self::DiskFull => PastedProblem::DiskFull,
        }
    }

    fn copied(self) -> CopiedProblem {
        match self {
            Self::MicrophoneDisconnected => CopiedProblem::MicrophoneDisconnected,
            Self::MicrophoneAccessOff => CopiedProblem::MicrophoneAccessOff,
            Self::MicrophoneStopped => CopiedProblem::MicrophoneStopped,
            Self::DiskFull => CopiedProblem::DiskFull,
        }
    }

    fn kept(self) -> KeptProblem {
        match self {
            Self::MicrophoneDisconnected => KeptProblem::MicrophoneDisconnected,
            Self::MicrophoneAccessOff => KeptProblem::MicrophoneAccessOff,
            Self::MicrophoneStopped => KeptProblem::MicrophoneStopped,
            Self::DiskFull => KeptProblem::DiskFull,
        }
    }
}

/// Why a transcription gave no text, as a note names it.
#[derive(Debug, Clone, PartialEq)]
pub enum Unheard {
    /// The server refused the API key.
    NoKey(String),
    /// The chosen model is not on this computer.
    NoModel(String),
    /// Anything else; the message is the cause's own.
    Other(String),
}

impl Unheard {
    fn message(self) -> String {
        match self {
            Self::NoKey(message) | Self::NoModel(message) | Self::Other(message) => message,
        }
    }

    fn failed(self, duration_ms: u32) -> Recording {
        let problem = match self {
            Self::NoKey(_) => FailedProblem::NoKey,
            Self::NoModel(_) => FailedProblem::NoModel,
            Self::Other(_) => FailedProblem::NotTranscribed,
        };
        Recording::Failed {
            duration_ms,
            problem,
            reason: self.message(),
        }
    }
}

impl From<servers::ServerError> for Unheard {
    fn from(error: servers::ServerError) -> Self {
        match error {
            servers::ServerError::Unauthorized { message } => Self::NoKey(message),
            other => Self::Other(other.into_message()),
        }
    }
}

impl From<local::LocalError> for Unheard {
    fn from(error: local::LocalError) -> Self {
        match error {
            local::LocalError::ModelMissing { message } => Self::NoModel(message),
            local::LocalError::NoAudio { message } | local::LocalError::Failed { message } => {
                Self::Other(message)
            }
        }
    }
}

/// Why an audio file has no text for `transcribe_file`.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "name")]
pub enum FileTextError {
    /// Neither a model on this computer nor a server is set up.
    NoTranscriber { message: String },
    /// The model or the server answered an error; the message is its own.
    NotTranscribed { message: String },
}

/// A recording for the worker to finish.
#[derive(Debug, Clone)]
pub struct Job {
    pub id: String,
    pub duration_ms: u32,
    /// Why the microphone ended it, when no one asked it to stop.
    pub ended: Option<Ended>,
    /// The settings when it was handed over, or why they could not be read.
    pub settings: Result<Settings, String>,
    pub kind: Kind,
}

/// A new recording, or a saved one transcribed again.
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    /// Just recorded: the text is pasted when that is asked for and allowed.
    New,
    /// Transcribed again from the reading pane: the text is copied, never
    /// pasted, since the person may be in another app by now. `before` is
    /// the note's front matter when it holds text, which a try that makes
    /// no new text puts back.
    Again { before: Option<Recording> },
}

/// What the worker takes from its channel.
pub enum Work {
    /// Finish a recording; `reply` hears the result the note does not say,
    /// when there is one (a failed retry that kept the old text).
    Recording {
        job: Job,
        reply: Option<oneshot::Sender<Option<Recording>>>,
    },
    /// The text of an audio file, for the `whispering` command: transcribed
    /// and cleaned up, never saved, copied or pasted.
    File {
        path: String,
        settings: Result<Settings, String>,
        reply: oneshot::Sender<Result<String, FileTextError>>,
    },
}

/// `recordings/`, and the ids queued or being worked on. Every change to the
/// folder holds the one lock, so a delete, an edit or the retention sweep
/// never lands inside a worker's write.
pub struct Folder {
    dir: PathBuf,
    in_flight: Mutex<BTreeSet<String>>,
}

impl Folder {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            in_flight: Mutex::new(BTreeSet::new()),
        }
    }

    fn hold(&self) -> MutexGuard<'_, BTreeSet<String>> {
        self.in_flight
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Take a recording that just stopped: its note says `transcribing`, and
    /// its id is in flight until the worker is done with it.
    pub fn begin(&self, id: &str, duration_ms: u32) -> Result<(), String> {
        let mut in_flight = self.hold();
        if in_flight.contains(id) {
            return Err(format!("Recording {id} is already being transcribed."));
        }
        recordings::write(&self.dir, id, &Recording::Transcribing { duration_ms }, "")?;
        in_flight.insert(id.to_string());
        Ok(())
    }

    /// Take a saved recording to transcribe again: its note says
    /// `transcribing` with the text it holds, and audio with no note gets
    /// one. Answers its length and, when the note holds text, its front
    /// matter, to put back if the try makes no new text. Refused while it
    /// is in flight, and for a recording with no audio.
    pub fn begin_again(&self, id: &str) -> Result<(u32, Option<Recording>), String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording's id"));
        }
        let mut in_flight = self.hold();
        if in_flight.contains(id) {
            return Err("This recording is already being transcribed.".to_string());
        }
        if !self.dir.join(format!("{id}.webm")).exists() {
            return Err("This recording has no audio to transcribe.".to_string());
        }
        let note = recordings::read(&self.dir, &[id.to_string()])?.pop();
        let duration_ms = note.as_ref().map_or(0, |note| note.recording.duration_ms());
        let text = note.as_ref().map_or("", |note| note.text.as_str());
        recordings::write(
            &self.dir,
            id,
            &Recording::Transcribing { duration_ms },
            text,
        )?;
        in_flight.insert(id.to_string());
        let before = note
            .filter(|note| !note.text.is_empty())
            .map(|note| note.recording);
        Ok((duration_ms, before))
    }

    /// Write `recording` over the note of `id`, with `text` or the body it
    /// has; refused when the note was deleted.
    pub fn update(
        &self,
        id: &str,
        recording: &Recording,
        text: Option<&str>,
    ) -> Result<(), NotUpdated> {
        let _held = self.hold();
        recordings::update(&self.dir, id, recording, text)
    }

    /// Whether the recording `id` still has its note: deleting one cancels it.
    pub fn exists(&self, id: &str) -> bool {
        let _held = self.hold();
        recordings::is_id(id) && self.dir.join(format!("{id}.md")).exists()
    }

    /// The worker is done with `id`.
    pub fn done(&self, id: &str) {
        self.hold().remove(id);
    }

    /// Replace the text of the recording `id` with a person's own. Only the
    /// body changes; audio with no note gets one, as `copied`. Refused while
    /// the recording is queued or being worked on, so the worker never
    /// writes over an edit.
    pub fn edit(&self, id: &str, text: &str) -> Result<(), String> {
        let in_flight = self.hold();
        if in_flight.contains(id) {
            return Err(
                "This recording is still being transcribed. Edit it once it is done.".to_string(),
            );
        }
        let recording = recordings::read(&self.dir, &[id.to_string()])?
            .pop()
            .map(|note| note.recording)
            .unwrap_or(Recording::Copied {
                duration_ms: 0,
                original: None,
                problem: None,
                reason: None,
            });
        recordings::write(&self.dir, id, &recording, text)
    }

    /// Delete the recording `id`, note and audio. One being worked on is
    /// cancelled: the worker writes nothing more for it and nothing goes out.
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let _held = self.hold();
        recordings::remove(&self.dir, id)
    }

    /// Delete every recording made more than `keep_days` days before `now`
    /// (milliseconds since 1970), note and audio, but one still queued or
    /// being worked on. Answers the ids deleted.
    pub fn delete_older(&self, keep_days: u32, now: i64) -> Result<Vec<String>, String> {
        if keep_days == 0 {
            return Err("Recordings are kept for at least one day.".to_string());
        }
        let in_flight = self.hold();
        let old: Vec<String> = recordings::list(&self.dir)?
            .into_iter()
            .map(|listed| listed.id)
            .filter(|id| recordings::is_older(id, keep_days, now) && !in_flight.contains(id))
            .collect();
        for id in &old {
            recordings::remove(&self.dir, id)?;
        }
        Ok(old)
    }

    /// Every recording, oldest first.
    pub fn list(&self) -> Result<Vec<Listed>, String> {
        recordings::list(&self.dir)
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
                Ok(()) => marked.push(id),
                Err(NotUpdated::Gone) => {}
                Err(NotUpdated::Failed(message)) => return Err(message),
            }
        }
        Ok(marked)
    }
}

/// Everything the worker does outside the folder, so a test can stand in
/// for the servers, the clipboard, the keyboard, the window and the clock.
pub trait Hands: Send + Sync + 'static {
    /// The transcript of `source` from `with`, in `language` when one is set.
    fn transcribe(
        &self,
        source: AudioSource,
        with: Transcriber,
        language: Option<String>,
    ) -> impl Future<Output = Result<Transcript, Unheard>> + Send;
    /// `text` cleaned up as `settings` say.
    fn clean(
        &self,
        settings: Result<Settings, String>,
        text: String,
    ) -> impl Future<Output = Cleanup> + Send;
    /// Put `text` on the clipboard.
    fn copy(&self, text: &str) -> Result<(), String>;
    /// Press the paste keys in the app in front.
    fn paste(&self) -> impl Future<Output = Result<(), String>> + Send;
    /// Whether Whispering's own window is in front, where nothing is pasted.
    fn in_front(&self) -> bool;
    /// Tell every window the note of `id` changed.
    fn changed(&self, id: &str);
    /// Now, in milliseconds since 1970.
    fn now(&self) -> i64;
}

/// Finish what comes down `work`, one at a time, until it closes. First,
/// notes a session that ended left unfinished are marked interrupted.
pub async fn run<H: Hands>(
    folder: Arc<Folder>,
    hands: Arc<H>,
    mut work: mpsc::UnboundedReceiver<Work>,
) {
    let recovering = folder.clone();
    match tauri::async_runtime::spawn_blocking(move || recovering.recover()).await {
        Ok(Ok(marked)) => marked.iter().for_each(|id| hands.changed(id)),
        Ok(Err(message)) => log::warn!("Unfinished recordings could not be marked: {message}"),
        Err(error) => log::warn!("Unfinished recordings could not be marked: {error}"),
    }
    while let Some(next) = work.recv().await {
        match next {
            Work::Recording { job, reply } => {
                let unwritten = settle(&folder, &hands, job).await;
                if let Some(reply) = reply {
                    let _ = reply.send(unwritten);
                }
            }
            Work::File {
                path,
                settings,
                reply,
            } => {
                let _ = reply.send(file_text(&*hands, path, settings).await);
            }
        }
    }
}

/// Finish `job`, and then let go of its id and sweep away old recordings.
/// A step that panics still ends the recording: the note never stays
/// `transcribing` or `cleaning`.
async fn settle<H: Hands>(folder: &Arc<Folder>, hands: &Arc<H>, job: Job) -> Option<Recording> {
    let id = job.id.clone();
    let duration_ms = job.duration_ms;
    let before = match &job.kind {
        Kind::Again { before } => before.clone(),
        Kind::New => None,
    };
    let keep_days = job
        .settings
        .as_ref()
        .ok()
        .and_then(|settings| settings.recordings_keep_days);
    let finishing = tauri::async_runtime::spawn(finish(folder.clone(), hands.clone(), job));
    let unwritten = match finishing.await {
        Ok(unwritten) => unwritten,
        Err(error) => {
            let failed = Recording::Failed {
                duration_ms,
                problem: FailedProblem::NotTranscribed,
                reason: format!("Transcription stopped: {error}"),
            };
            let (written, unwritten) = match before {
                Some(before) => (before, Some(failed)),
                None => (failed, None),
            };
            if folder.update(&id, &written, None).is_ok() {
                hands.changed(&id);
            }
            unwritten
        }
    };
    folder.done(&id);
    if let Some(keep_days) = keep_days {
        let sweeping = folder.clone();
        let now = hands.now();
        match tauri::async_runtime::spawn_blocking(move || {
            sweeping.delete_older(keep_days.get(), now)
        })
        .await
        {
            Ok(Ok(deleted)) => deleted.iter().for_each(|id| hands.changed(id)),
            Ok(Err(message)) => log::warn!("Old recordings could not be deleted: {message}"),
            Err(error) => log::warn!("Old recordings could not be deleted: {error}"),
        }
    }
    unwritten
}

/// Transcribe the recording, clean up its text, deliver it, and write each
/// step to its note. Answers the result the note does not say: a try at a
/// recording that already had text which made no new text puts the note
/// back as it was, so its result is for the pill alone.
async fn finish<H: Hands>(folder: Arc<Folder>, hands: Arc<H>, job: Job) -> Option<Recording> {
    let Job {
        id,
        duration_ms,
        ended,
        settings,
        kind,
    } = job;
    let (pastes, before) = match kind {
        Kind::New => (true, None),
        Kind::Again { before } => (false, before),
    };
    // Write `recording`, with `text` or the body the note has. False when
    // the note is gone: the recording was deleted, and nothing more is done.
    let write =
        |recording: &Recording, text: Option<&str>| match folder.update(&id, recording, text) {
            Ok(()) => {
                hands.changed(&id);
                true
            }
            Err(NotUpdated::Gone) => false,
            // The text still goes out: the words matter more than the note.
            Err(NotUpdated::Failed(message)) => {
                log::warn!("{message}");
                true
            }
        };
    // An end with no new text. A note that holds text keeps it and its
    // front matter, and the result is answered for the pill.
    let unmade = |recording: Recording| match &before {
        Some(before) => {
            write(before, None);
            Some(recording)
        }
        None => {
            write(&recording, None);
            None
        }
    };

    let chosen = settings.clone().unwrap_or_default();
    let Some(transcriber) = chosen.transcriber() else {
        return unmade(Recording::Kept {
            duration_ms,
            problem: ended.map_or(KeptProblem::NoTranscriber, Ended::kept),
            reason: None,
        });
    };
    let language =
        Some(chosen.transcription_language.clone()).filter(|language| !language.is_empty());
    let heard = hands
        .transcribe(
            AudioSource::Recording { id: id.clone() },
            transcriber,
            language,
        )
        .await;
    let Transcript { original, text } = match heard {
        Ok(transcript) => transcript,
        Err(unheard) => return unmade(unheard.failed(duration_ms)),
    };
    if original.is_empty() {
        return unmade(Recording::Kept {
            duration_ms,
            problem: ended.map_or(KeptProblem::NoSpeech, Ended::kept),
            reason: None,
        });
    }

    // The text is saved before cleanup or delivery is tried.
    let saying = if cleanup::will_clean(&settings, &text) {
        Recording::Cleaning { duration_ms }
    } else {
        Recording::Transcribing { duration_ms }
    };
    if !write(&saying, Some(&text)) {
        return None;
    }
    let (text, not_cleaned) = match hands.clean(settings, text.clone()).await {
        Cleanup::Cleaned { text } => (text, None),
        Cleanup::Skipped => (text, None),
        Cleanup::NotCleaned { reason } => (text, Some(reason)),
    };

    // Deleting the recording cancels it: nothing goes out for a note that is gone.
    if !folder.exists(&id) {
        return None;
    }
    if let Err(reason) = hands.copy(&text) {
        write(
            &Recording::Failed {
                duration_ms,
                problem: FailedProblem::NotCopied,
                reason,
            },
            Some(&text),
        );
        return None;
    }
    let pasting = pastes && chosen.output_paste && !hands.in_front();
    let pasted = if pasting {
        Some(hands.paste().await)
    } else {
        None
    };
    write(
        &delivered(duration_ms, ended, &original, &text, not_cleaned, pasted),
        Some(&text),
    );
    None
}

/// What became of text that reached the clipboard. It carries one problem,
/// the first that happened: the microphone ending the recording, then
/// cleanup, then the paste. `original` is kept when the text is no longer
/// the server's own words. `pasted` is None when no paste was asked for.
fn delivered(
    duration_ms: u32,
    ended: Option<Ended>,
    original: &str,
    text: &str,
    not_cleaned: Option<String>,
    pasted: Option<Result<(), String>>,
) -> Recording {
    let original = (original != text).then(|| original.to_string());
    match pasted {
        Some(Ok(())) => {
            let (problem, reason) = match (ended, not_cleaned) {
                (Some(ended), _) => (Some(ended.pasted()), None),
                (None, Some(reason)) => (Some(PastedProblem::NotCleaned), Some(reason)),
                (None, None) => (None, None),
            };
            Recording::Pasted {
                duration_ms,
                original,
                problem,
                reason,
            }
        }
        not_pasted => {
            let (problem, reason) = match (ended, not_cleaned, not_pasted) {
                (Some(ended), _, _) => (Some(ended.copied()), None),
                (None, Some(reason), _) => (Some(CopiedProblem::NotCleaned), Some(reason)),
                (None, None, Some(Err(reason))) => (Some(CopiedProblem::NotPasted), Some(reason)),
                (None, None, _) => (None, None),
            };
            Recording::Copied {
                duration_ms,
                original,
                problem,
                reason,
            }
        }
    }
}

/// The text of the audio file at `path`, transcribed and cleaned up as
/// `settings` say; empty when no speech was heard, and without cleanup
/// when cleanup could not improve it.
async fn file_text<H: Hands>(
    hands: &H,
    path: String,
    settings: Result<Settings, String>,
) -> Result<String, FileTextError> {
    let chosen = settings.clone().unwrap_or_default();
    let Some(transcriber) = chosen.transcriber() else {
        return Err(FileTextError::NoTranscriber {
            message: "No transcription server is set.".to_string(),
        });
    };
    let language =
        Some(chosen.transcription_language.clone()).filter(|language| !language.is_empty());
    let heard = hands
        .transcribe(AudioSource::File { path }, transcriber, language)
        .await
        .map_err(|unheard| FileTextError::NotTranscribed {
            message: unheard.message(),
        })?;
    if heard.original.is_empty() {
        return Ok(String::new());
    }
    Ok(match hands.clean(settings, heard.text.clone()).await {
        Cleanup::Cleaned { text } => text,
        _ => heard.text,
    })
}

/// The worker as the app holds it: the folder and the queue.
pub struct Worker {
    folder: Arc<Folder>,
    work: mpsc::UnboundedSender<Work>,
}

/// The worker's hands in the app: the servers, the model here, the
/// clipboard, the paste keys and the main window.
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

    fn clean(
        &self,
        settings: Result<Settings, String>,
        text: String,
    ) -> impl Future<Output = Cleanup> + Send {
        let app = self.app.clone();
        cleanup::clean_with(self.data.clone(), settings, text, move |base_url| {
            keys::read(&app, base_url)
        })
    }

    fn copy(&self, text: &str) -> Result<(), String> {
        use tauri_plugin_clipboard_manager::ClipboardExt;
        self.app
            .clipboard()
            .write_text(text.to_string())
            .map_err(|error| format!("The clipboard refused the text: {error}"))
    }

    fn paste(&self) -> impl Future<Output = Result<(), String>> + Send {
        paste::paste()
    }

    fn in_front(&self) -> bool {
        self.app
            .get_webview_window(crate::WINDOW)
            .and_then(|window| window.is_focused().ok())
            .unwrap_or(false)
    }

    fn changed(&self, id: &str) {
        changed(&self.app, id);
    }

    fn now(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_millis() as i64)
    }
}

/// Tell every window the note of `id` changed.
fn changed<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let _ = app.emit(RECORDINGS_CHANGED, RecordingChanged { id: id.to_string() });
}

/// Start the worker for the app: it marks what the last session left
/// unfinished, off the main thread, then takes recordings as they come.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let folder = Arc::new(Folder::new(files::recordings_dir(app)?));
    let (work, queue) = mpsc::unbounded_channel();
    app.manage(Worker {
        folder: folder.clone(),
        work,
    });
    let hands = Arc::new(Desktop {
        app: app.clone(),
        data: files::data_dir(app)?,
    });
    tauri::async_runtime::spawn(run(folder, hands, queue));
    Ok(())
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
    tauri::async_runtime::spawn_blocking(move || work(&folder))
        .await
        .map_err(|error| error.to_string())?
}

/// Hand a recording the page just stopped to the worker: its note says
/// `transcribing` now, and the worker transcribes, cleans up and delivers
/// it in turn. `ended` is why the microphone ended it, when it did. The
/// settings are read now. For now the page records, so this is how a
/// recording reaches Rust; it goes once Rust holds the microphone.
#[tauri::command]
#[specta::specta]
pub async fn recording_finish<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
    id: String,
    duration_ms: u32,
    ended: Option<Ended>,
) -> Result<(), String> {
    let settings = settings_now(&app);
    let beginning = id.clone();
    on_folder(&worker, move |folder| folder.begin(&beginning, duration_ms)).await?;
    changed(&app, &id);
    let job = Job {
        id: id.clone(),
        duration_ms,
        ended,
        settings,
        kind: Kind::New,
    };
    worker
        .work
        .send(Work::Recording { job, reply: None })
        .map_err(|_| {
            worker.folder.done(&id);
            "Whispering's worker has stopped.".to_string()
        })
}

/// Transcribe the saved recording `id` again, in turn after any recording
/// before it, then clean up and copy its text; it is never pasted. Answers
/// once it is done, with what became of the try when the note does not say
/// it: a recording that had text keeps its text and front matter when the
/// try makes none, and the answer is the failure, for the pill. Refused
/// while the recording is being transcribed, and for one with no audio.
#[tauri::command]
#[specta::specta]
pub async fn recording_transcribe<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
    id: String,
) -> Result<Option<Recording>, String> {
    let settings = settings_now(&app);
    let beginning = id.clone();
    let (duration_ms, before) =
        on_folder(&worker, move |folder| folder.begin_again(&beginning)).await?;
    changed(&app, &id);
    let (reply, answer) = oneshot::channel();
    let job = Job {
        id: id.clone(),
        duration_ms,
        ended: None,
        settings,
        kind: Kind::Again { before },
    };
    if worker
        .work
        .send(Work::Recording {
            job,
            reply: Some(reply),
        })
        .is_err()
    {
        worker.folder.done(&id);
        return Err("Whispering's worker has stopped.".to_string());
    }
    answer
        .await
        .map_err(|_| "Whispering's worker has stopped.".to_string())
}

/// Every recording, oldest first: its id, its note's front matter and text,
/// and whether its audio is there. One call reads them all.
#[tauri::command]
#[specta::specta]
pub async fn recordings_list(worker: State<'_, Worker>) -> Result<Vec<Listed>, String> {
    on_folder(&worker, |folder| folder.list()).await
}

/// Replace the text of the recording `id` with a person's own. Only the
/// text changes. Refused while the recording is being transcribed.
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
pub async fn recordings_delete_older<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
    keep_days: u32,
) -> Result<u32, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64);
    let deleted = on_folder(&worker, move |folder| folder.delete_older(keep_days, now)).await?;
    deleted.iter().for_each(|id| changed(&app, id));
    Ok(deleted.len() as u32)
}

/// The text of the audio file at `path`, an absolute one, transcribed and
/// cleaned up as a recording is, in turn after any recording before it.
/// Empty when no speech was heard. It saves, copies and pastes nothing.
#[tauri::command]
#[specta::specta]
pub async fn transcribe_file<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
    path: String,
) -> Result<String, FileTextError> {
    let stopped = || FileTextError::NotTranscribed {
        message: "Whispering's worker has stopped.".to_string(),
    };
    let (reply, answer) = oneshot::channel();
    worker
        .work
        .send(Work::File {
            path,
            settings: settings_now(&app),
            reply,
        })
        .map_err(|_| stopped())?;
    answer.await.map_err(|_| stopped())?
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::time::Duration;

    use super::*;

    const SAID: &str = "remind me to send the invoice b4 friday";
    const DAY: i64 = 86_400_000;
    /// 2026-10-30T22:41:05.123Z, the time in `OLD`.
    const OLD_AT: i64 = 1_793_400_065_123;
    const OLD: &str = "2026-10-30T22-41-05-123Z-k3x9a2f8";

    /// What the fake does when asked to transcribe one source.
    type Step = Box<dyn Fn() -> Result<Transcript, Unheard> + Send + Sync>;

    /// The worker's hands, standing in for the servers, clipboard and window.
    #[derive(Default)]
    struct Fake {
        /// What each recording or file is heard as; `SAID` by default.
        heard: Mutex<HashMap<String, Step>>,
        /// How long each transcription takes.
        slow: Mutex<HashMap<String, Duration>>,
        /// What cleanup answers; skipped by default.
        cleaned: Mutex<Option<Box<dyn Fn() -> Cleanup + Send + Sync>>>,
        copy_refused: Mutex<Option<String>>,
        paste_refused: Mutex<Option<String>>,
        in_front: std::sync::atomic::AtomicBool,
        /// What happened, in order.
        log: Mutex<Vec<String>>,
    }

    impl Fake {
        fn hear(
            &self,
            source: &str,
            step: impl Fn() -> Result<Transcript, Unheard> + Send + Sync + 'static,
        ) {
            self.heard
                .lock()
                .unwrap()
                .insert(source.to_string(), Box::new(step));
        }

        fn log(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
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
            let heard = match self.heard.lock().unwrap().get(&key) {
                Some(step) => step(),
                None => said(SAID),
            };
            async move {
                if let Some(slow) = slow {
                    tokio::time::sleep(slow).await;
                }
                heard
            }
        }

        fn clean(
            &self,
            _settings: Result<Settings, String>,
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

        fn copy(&self, text: &str) -> Result<(), String> {
            match self.copy_refused.lock().unwrap().clone() {
                Some(reason) => Err(reason),
                None => {
                    self.note(format!("copy {text}"));
                    Ok(())
                }
            }
        }

        fn paste(&self) -> impl Future<Output = Result<(), String>> + Send {
            let refused = self.paste_refused.lock().unwrap().clone();
            if refused.is_none() {
                self.note("paste".to_string());
            }
            async move { refused.map_or(Ok(()), Err) }
        }

        fn in_front(&self) -> bool {
            self.in_front.load(std::sync::atomic::Ordering::SeqCst)
        }

        fn changed(&self, id: &str) {
            self.note(format!("changed {id}"));
        }

        fn now(&self) -> i64 {
            OLD_AT + 30 * DAY
        }
    }

    /// A folder in a fresh temporary directory, with the hands.
    struct World {
        _dir: tempfile::TempDir,
        folder: Arc<Folder>,
        hands: Arc<Fake>,
    }

    fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        World {
            folder: Arc::new(Folder::new(dir.path().to_path_buf())),
            _dir: dir,
            hands: Arc::new(Fake::default()),
        }
    }

    impl World {
        fn dir(&self) -> &std::path::Path {
            &self.folder.dir
        }

        /// A recording `id` with audio, its note written as `begin` writes it.
        fn recorded(&self, id: &str) -> Job {
            std::fs::write(self.dir().join(format!("{id}.webm")), "audio").unwrap();
            self.folder.begin(id, 4200).unwrap();
            job(id, Settings::default(), Kind::New)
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

        fn finish(&self, job: Job) -> Option<Recording> {
            let (reply, answer) = oneshot::channel();
            self.run(vec![Work::Recording {
                job,
                reply: Some(reply),
            }]);
            answer.blocking_recv().unwrap()
        }
    }

    fn job(id: &str, settings: Settings, kind: Kind) -> Job {
        Job {
            id: id.to_string(),
            duration_ms: 4200,
            ended: None,
            settings: Ok(settings),
            kind,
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

    fn pasting() -> Settings {
        Settings {
            output_paste: true,
            ..Settings::default()
        }
    }

    #[test]
    fn a_new_recording_is_transcribed_copied_pasted_and_its_note_says_so() {
        let world = world();
        let job = job("a", pasting(), Kind::New);
        std::fs::write(world.dir().join("a.webm"), "audio").unwrap();
        world.folder.begin("a", 4200).unwrap();
        assert_eq!(
            world.note("a"),
            Some((Recording::Transcribing { duration_ms: 4200 }, String::new()))
        );

        assert_eq!(world.finish(job), None);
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
                "transcribe a",
                "changed a",
                &format!("copy {SAID}"),
                "paste",
                "changed a"
            ]
        );
        // Done with: an edit is allowed again.
        world.folder.edit("a", "typed by hand").unwrap();
    }

    #[test]
    fn nothing_is_pasted_into_whispering_itself_or_when_paste_is_off() {
        let world = world();
        world
            .hands
            .in_front
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let mut first = world.recorded("a");
        first.settings = Ok(pasting());
        world.finish(first);
        assert_eq!(world.note("a").unwrap().0, copied(None, None, None));
        world
            .hands
            .in_front
            .store(false, std::sync::atomic::Ordering::SeqCst);
        world.finish(world.recorded("b"));
        assert_eq!(world.note("b").unwrap().0, copied(None, None, None));
        assert!(!world.hands.log().contains(&"paste".to_string()));
    }

    #[test]
    fn a_paste_that_cannot_land_leaves_the_text_copied_and_says_why() {
        let world = world();
        *world.hands.paste_refused.lock().unwrap() = Some("macOS has not allowed pasting.".into());
        let mut job = world.recorded("a");
        job.settings = Ok(pasting());
        world.finish(job);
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
        world.run(vec![
            Work::Recording {
                job: first,
                reply: None,
            },
            Work::Recording {
                job: second,
                reply: None,
            },
        ]);
        let steps: Vec<String> = world
            .hands
            .log()
            .into_iter()
            .filter(|entry| !entry.starts_with("changed"))
            .collect();
        assert_eq!(
            steps,
            [
                "transcribe a",
                "copy the long one",
                "transcribe b",
                "copy the short one"
            ]
        );
    }

    #[test]
    fn a_server_that_times_out_fails_its_recording_and_the_next_goes_on() {
        let world = world();
        world.hands.hear("a", || {
            Err(Unheard::Other(
                "http://localhost:9999/v1/audio/transcriptions did not answer in time.".into(),
            ))
        });
        let (first, second) = (world.recorded("a"), world.recorded("b"));
        world.run(vec![
            Work::Recording {
                job: first,
                reply: None,
            },
            Work::Recording {
                job: second,
                reply: None,
            },
        ]);
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Failed {
                    duration_ms: 4200,
                    problem: FailedProblem::NotTranscribed,
                    reason: "http://localhost:9999/v1/audio/transcriptions did not answer in time."
                        .into()
                },
                String::new()
            ))
        );
        assert_eq!(world.note("b").unwrap().0, copied(None, None, None));
    }

    #[test]
    fn a_refused_key_or_a_missing_model_names_what_settings_can_repair() {
        let world = world();
        world.hands.hear("a", || {
            Err(Unheard::NoKey(
                "The server did not accept the API key (401).".into(),
            ))
        });
        world.hands.hear("b", || {
            Err(Unheard::NoModel("The model is not downloaded.".into()))
        });
        world.finish(world.recorded("a"));
        world.finish(world.recorded("b"));
        assert!(matches!(
            world.note("a").unwrap().0,
            Recording::Failed {
                problem: FailedProblem::NoKey,
                ..
            }
        ));
        assert!(matches!(
            world.note("b").unwrap().0,
            Recording::Failed {
                problem: FailedProblem::NoModel,
                ..
            }
        ));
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
        assert_eq!(world.note("a"), None);
        assert_eq!(std::fs::read_dir(world.dir()).unwrap().count(), 0);
        assert!(!world
            .hands
            .log()
            .iter()
            .any(|entry| entry.starts_with("copy")));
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
        assert_eq!(world.note("a"), None);
        assert!(!world
            .hands
            .log()
            .iter()
            .any(|entry| entry.starts_with("copy")));
    }

    #[test]
    fn a_recording_deleted_while_it_waits_its_turn_is_never_transcribed_back() {
        let world = world();
        let job = world.recorded("a");
        world.folder.delete("a").unwrap();
        world.finish(job);
        assert_eq!(std::fs::read_dir(world.dir()).unwrap().count(), 0);
        assert!(!world
            .hands
            .log()
            .iter()
            .any(|entry| entry.starts_with("copy")));
    }

    #[test]
    fn the_note_says_cleaning_while_cleanup_runs_then_the_cleaned_text_with_the_original() {
        let world = world();
        let dir = world.dir().to_path_buf();
        let seen = Arc::new(Mutex::new(None));
        let seeing = seen.clone();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(move || {
            *seeing.lock().unwrap() = recordings::read(&dir, &["a".to_string()]).unwrap().pop();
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
            (during.recording, during.text.as_str()),
            (Recording::Cleaning { duration_ms: 4200 }, SAID)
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
    fn the_microphone_ending_a_recording_is_its_problem_whatever_came_after() {
        let world = world();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(|| Cleanup::NotCleaned {
            reason: "Too slow.".into(),
        }));
        let mut job = world.recorded("a");
        job.ended = Some(Ended::MicrophoneDisconnected);
        world.finish(job);
        assert_eq!(
            world.note("a").unwrap().0,
            copied(None, Some(CopiedProblem::MicrophoneDisconnected), None)
        );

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
        let refused = || Some(Err("No Accessibility.".to_string()));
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
            delivered(1, None, "a", "a", Some("slow".into()), Some(Ok(()))),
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
        job.settings = Ok(Settings {
            transcription_provider: crate::settings::Provider::Server,
            ..Settings::default()
        });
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
        assert!(!world
            .hands
            .log()
            .iter()
            .any(|entry| entry.starts_with("copy")));
    }

    #[test]
    fn text_the_clipboard_refuses_is_kept_in_the_note() {
        let world = world();
        *world.hands.copy_refused.lock().unwrap() = Some("The clipboard is busy".into());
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
        // The id is let go of: the recording can be edited and transcribed again.
        world.folder.edit("a", "typed").unwrap();
    }

    /// A saved recording `id` with audio and a note that says `recording`
    /// with `text`, handed to the worker again.
    fn again(
        world: &World,
        id: &str,
        recording: &Recording,
        text: &str,
    ) -> (Job, Option<Recording>) {
        std::fs::write(world.dir().join(format!("{id}.webm")), "audio").unwrap();
        recordings::write(world.dir(), id, recording, text).unwrap();
        let (duration_ms, before) = world.folder.begin_again(id).unwrap();
        assert_eq!(duration_ms, recording.duration_ms());
        let job = job(
            id,
            pasting(),
            Kind::Again {
                before: before.clone(),
            },
        );
        (job, before)
    }

    #[test]
    fn transcribing_again_says_transcribing_with_the_old_text_until_there_is_new_text() {
        let world = world();
        let old = copied(
            None,
            Some(CopiedProblem::NotPasted),
            Some("No Accessibility."),
        );
        let (job, before) = again(&world, "a", &old, "the old text");
        assert_eq!(before, Some(old));
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Transcribing { duration_ms: 4200 },
                "the old text".into()
            ))
        );
        // A recording being worked on is neither edited nor queued twice.
        assert!(world.folder.edit("a", "typed").is_err());
        assert!(world.folder.begin_again("a").is_err());

        assert_eq!(world.finish(job), None);
        // Copied, never pasted, though paste is on.
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
        assert!(!world.hands.log().contains(&"paste".to_string()));
    }

    #[test]
    fn a_failed_retry_of_a_recording_with_text_keeps_its_text_and_front_matter() {
        let world = world();
        let old = copied(
            Some("helo"),
            Some(CopiedProblem::NotPasted),
            Some("No Accessibility."),
        );
        world.hands.hear("a", || {
            Err(Unheard::Other("The server answered 500: overloaded".into()))
        });
        let (job, _) = again(&world, "a", &old, "hello");
        let failed = Recording::Failed {
            duration_ms: 4200,
            problem: FailedProblem::NotTranscribed,
            reason: "The server answered 500: overloaded".into(),
        };
        assert_eq!(world.finish(job), Some(failed));
        assert_eq!(world.note("a"), Some((old.clone(), "hello".into())));

        // Hearing nothing the second time is no new text either.
        world.hands.hear("a", || said(""));
        let (job, _) = again(&world, "a", &old, "hello");
        assert!(matches!(
            world.finish(job),
            Some(Recording::Kept {
                problem: KeptProblem::NoSpeech,
                ..
            })
        ));
        assert_eq!(world.note("a"), Some((old, "hello".into())));
    }

    #[test]
    fn a_failed_retry_of_a_recording_with_no_text_is_marked_failed() {
        let world = world();
        let kept = Recording::Kept {
            duration_ms: 4200,
            problem: KeptProblem::Interrupted,
            reason: None,
        };
        world.hands.hear("a", || {
            Err(Unheard::Other("The server answered 500".into()))
        });
        let (job, before) = again(&world, "a", &kept, "");
        assert_eq!(before, None);
        assert_eq!(world.finish(job), None);
        assert_eq!(
            world.note("a").unwrap().0,
            Recording::Failed {
                duration_ms: 4200,
                problem: FailedProblem::NotTranscribed,
                reason: "The server answered 500".into()
            }
        );
    }

    #[test]
    fn audio_with_no_note_can_be_transcribed_and_a_recording_without_audio_cannot() {
        let world = world();
        std::fs::write(world.dir().join("a.webm"), "audio").unwrap();
        let (duration_ms, before) = world.folder.begin_again("a").unwrap();
        assert_eq!((duration_ms, before.clone()), (0, None));
        let mut job = job("a", Settings::default(), Kind::Again { before });
        job.duration_ms = 0;
        world.finish(job);
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Copied {
                    duration_ms: 0,
                    original: None,
                    problem: None,
                    reason: None
                },
                SAID.into()
            ))
        );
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
        world.folder.edit("b", "typed").unwrap();
        let unsaid = Recording::Copied {
            duration_ms: 0,
            original: None,
            problem: None,
            reason: None,
        };
        assert_eq!(world.note("b"), Some((unsaid, "typed".into())));
    }

    #[test]
    fn retention_never_deletes_a_recording_still_queued_or_in_progress() {
        let world = world();
        let queued = format!("{OLD}-queued");
        let done = format!("{OLD}-done");
        let recent = "2026-11-28T09-00-00-000Z-recent1";
        world.recorded(&queued);
        std::fs::write(world.dir().join(format!("{done}.webm")), "audio").unwrap();
        recordings::write(world.dir(), &done, &copied(None, None, None), "old").unwrap();
        recordings::write(world.dir(), recent, &copied(None, None, None), "new").unwrap();
        recordings::write(world.dir(), "sample", &copied(None, None, None), "no time").unwrap();

        let deleted = world.folder.delete_older(7, OLD_AT + 30 * DAY).unwrap();
        assert_eq!(deleted, [done]);
        let left: Vec<String> = world
            .folder
            .list()
            .unwrap()
            .into_iter()
            .map(|listed| listed.id)
            .collect();
        assert_eq!(
            left,
            [queued.clone(), recent.to_string(), "sample".to_string()]
        );

        world.folder.done(&queued);
        assert_eq!(
            world.folder.delete_older(7, OLD_AT + 30 * DAY).unwrap(),
            [queued]
        );
        assert!(world.folder.delete_older(0, OLD_AT).is_err());
    }

    #[test]
    fn the_worker_sweeps_old_recordings_after_each_recording_when_settings_keep_days() {
        let world = world();
        recordings::write(world.dir(), OLD, &copied(None, None, None), "old").unwrap();
        let mut job = world.recorded("2026-11-29T09-00-00-000Z-newone1");
        job.settings = Ok(Settings {
            recordings_keep_days: std::num::NonZeroU32::new(7),
            ..Settings::default()
        });
        world.finish(job);
        assert_eq!(world.note(OLD), None);
        assert!(world.hands.log().contains(&format!("changed {OLD}")));
        assert!(world.note("2026-11-29T09-00-00-000Z-newone1").is_some());
    }

    #[test]
    fn at_launch_unfinished_notes_are_marked_interrupted_and_nothing_is_transcribed() {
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
        // Handed over by this session before the sweep reached it.
        world.folder.begin("e", 300).unwrap();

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
        assert_eq!(
            world.note("e").unwrap().0,
            Recording::Transcribing { duration_ms: 300 }
        );
        assert_eq!(world.hands.log(), ["changed a", "changed b"]);
    }

    #[test]
    fn a_files_text_is_transcribed_and_cleaned_and_goes_nowhere() {
        let world = world();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(|| Cleanup::Cleaned {
            text: "Cleaned.".into(),
        }));
        world.hands.hear("/tmp/silence.wav", || said(""));
        let (first, first_text) = oneshot::channel();
        let (second, second_text) = oneshot::channel();
        let (third, third_text) = oneshot::channel();
        let none = Settings {
            transcription_provider: crate::settings::Provider::Server,
            ..Settings::default()
        };
        world.run(vec![
            Work::File {
                path: "/tmp/talk.m4a".into(),
                settings: Ok(Settings::default()),
                reply: first,
            },
            Work::File {
                path: "/tmp/silence.wav".into(),
                settings: Ok(Settings::default()),
                reply: second,
            },
            Work::File {
                path: "/tmp/talk.m4a".into(),
                settings: Ok(none),
                reply: third,
            },
        ]);
        assert_eq!(first_text.blocking_recv().unwrap(), Ok("Cleaned.".into()));
        assert_eq!(second_text.blocking_recv().unwrap(), Ok(String::new()));
        assert!(matches!(
            third_text.blocking_recv().unwrap(),
            Err(FileTextError::NoTranscriber { .. })
        ));
        assert!(!world
            .hands
            .log()
            .iter()
            .any(|entry| entry.starts_with("copy") || entry.starts_with("changed")));
        assert_eq!(
            std::fs::read_dir(world.dir()).map_or(0, |entries| entries.count()),
            0
        );
    }
}
