//! Audio stays at recordings/<id>.webm from the first write. Only Stop
//! and an explicit Transcribe enqueue jobs. Files on disk are never work.
//! A crash loses the in-memory queue, leaving audio and any saved transcript
//! available for review. Startup imports legacy files without delivery.

use std::collections::BTreeMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_epicenter_recorder::EndedReason;
use tauri_plugin_epicenter_transcription::TranscriptionError;
use tokio::sync::mpsc;

use crate::cleanup::{self, Cleanup};
use crate::dictionary::Dictionary;
use crate::recordings::{self, Listed, Problem, Recording};
use crate::settings::{Settings, Transcriber};
use crate::{files, keys, local, paste, servers};

/// The event a change sends to every window: a `RecordingChanged` for a
/// step of a recording, or null for a general refresh.
pub const RECORDINGS_CHANGED: &str = "recordings-changed";
pub const UNSAVED_RESOLVED: &str = "unsaved-resolved";

/// A step of a new recording or of a retry, which the pill shows.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct RecordingChanged {
    pub unsaved: bool,
    pub id: String,
    /// What the recording is doing, or how it ended.
    pub note: Step,
}

/// Live progress is sent to the windows but never written to SQLite.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Progress {
    /// With the model or the server, or waiting its turn for them.
    Transcribing { duration_ms: u32 },
    /// With the cleanup model.
    Cleaning { duration_ms: u32 },
}

/// History and the pill show either live progress or a completed outcome.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(untagged)]
pub enum Step {
    Working(Progress),
    Ended(Recording),
}

/// Why the microphone stopped on its own. For delivered text this takes
/// precedence over cleanup and paste problems.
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

impl From<Ended> for Problem {
    fn from(ended: Ended) -> Self {
        match ended {
            Ended::MicrophoneDisconnected => Self::MicrophoneDisconnected,
            Ended::MicrophoneAccessOff => Self::MicrophoneAccessOff,
            Ended::MicrophoneStopped => Self::MicrophoneStopped,
            Ended::DiskFull => Self::DiskFull,
        }
    }
}

/// Why transcription produced no text, with the original error message.
#[derive(Debug, Clone, PartialEq)]
pub struct Unheard {
    pub problem: Problem,
    pub message: String,
}

impl From<servers::ServerError> for Unheard {
    fn from(error: servers::ServerError) -> Self {
        let problem = match error {
            servers::ServerError::Unauthorized { .. } => Problem::NoKey,
            _ => Problem::NotTranscribed,
        };
        Self {
            problem,
            message: error.into_message(),
        }
    }
}

impl Unheard {
    pub fn failed(message: String) -> Self {
        Self {
            problem: Problem::NotTranscribed,
            message,
        }
    }
}

impl From<TranscriptionError> for Unheard {
    fn from(error: TranscriptionError) -> Self {
        match error {
            TranscriptionError::ModelUnavailable { message } => Self {
                problem: Problem::NoModel,
                message,
            },
            TranscriptionError::AudioReadError { message }
            | TranscriptionError::ModelLoadError { message }
            | TranscriptionError::TranscriptionError { message } => Self::failed(message),
        }
    }
}

/// One caller owns these words. Practice can show partial text for review,
/// but a script must only receive a complete result.
#[derive(Clone, Debug, serde::Serialize, specta::Type)]
pub struct Review {
    pub text: String,
    pub warning: Option<String>,
}

impl Review {
    pub fn for_script(self) -> Result<String, String> {
        match self.warning {
            Some(message) => Err(message),
            None => Ok(self.text),
        }
    }
}

pub type Transcript = tokio::sync::oneshot::Sender<Result<Review, String>>;

/// Keep command recording IDs recognizable in History.
pub const COMMAND_SUFFIX: &str = "-cli";

#[derive(Debug)]
enum Output {
    Clipboard(Option<paste::Destination>),
    Command(Option<Transcript>),
}

/// A single explicit request, with its settings and output destination.
#[derive(Debug)]
pub struct Job {
    output: Output,
    pub id: String,
    pub duration_ms: u32,
    /// Why the microphone ended it, when no one asked it to stop.
    pub ended: Option<Ended>,
    /// Settings captured at Start or manual Transcribe.
    pub settings: Result<Settings, String>,
}

#[cfg(test)]
impl Job {
    pub(crate) fn has_destination(&self) -> bool {
        matches!(self.output, Output::Clipboard(Some(_)))
    }
}

/// Tells the windows the folders changed, with the step when it is one.
type Tell = Box<dyn Fn(Option<RecordingChanged>) + Send + Sync>;

/// Completed text available in this process until saved or discarded.
#[derive(Clone, Serialize, specta::Type)]
pub struct Unsaved {
    id: String,
    text: String,
    note: Recording,
    error: String,
}

#[derive(Serialize, specta::Type)]
pub struct History {
    rows: Vec<Listed>,
    unsaved: Vec<Unsaved>,
    error: Option<String>,
}

struct Pending {
    result: Unsaved,
    previous: Option<recordings::Stored>,
}

#[derive(Clone)]
enum Active {
    Capturing,
    Processing(Progress),
}

/// Authoritative in-process ownership. No job is reconstructed from disk.
pub struct Folder {
    active: std::sync::Mutex<BTreeMap<String, Active>>,
    revision: std::sync::atomic::AtomicU64,
    pending: std::sync::Mutex<BTreeMap<String, Pending>>,
    data: PathBuf,
    recordings: PathBuf,
    working: PathBuf,
    tell: Tell,
}

/// The answer to a delete of a recording the worker has.
const BUSY: &str = "This recording is being transcribed. Try once it is done.";

/// The answer to transcribing again a recording with no audio.
const NO_AUDIO: &str = "This recording has no audio to transcribe.";

/// The answer to a delete of a recording that is not there.
const GONE: &str = "This recording is not in the list now: it was deleted.";

// A capture is private until Stop. Unsaved results replace their stale disk rows.
fn hidden(id: &str, active: &BTreeMap<String, Active>, unsaved: &[Unsaved]) -> bool {
    matches!(active.get(id), Some(Active::Capturing)) || unsaved.iter().any(|item| item.id == id)
}

impl Folder {
    /// The folders in `data`, the app's data directory.
    pub fn new(data: &Path, tell: Tell) -> Self {
        Self {
            active: Default::default(),
            revision: Default::default(),
            pending: Default::default(),
            data: data.to_path_buf(),
            recordings: data.join(files::RECORDINGS),
            working: data.join(files::WORKING),
            tell,
        }
    }

    /// Say the folders changed, with no step to show.
    fn changed(&self) {
        self.revision
            .fetch_add(1, std::sync::atomic::Ordering::Release);
        (self.tell)(None);
    }

    /// Say what the recording `id` is doing now, or how it ended.
    fn said(&self, id: &str, note: Step) {
        self.revision
            .fetch_add(1, std::sync::atomic::Ordering::Release);
        let unsaved = self.pending.lock().unwrap().contains_key(id);
        (self.tell)(Some(RecordingChanged {
            unsaved,
            id: id.to_string(),
            note,
        }));
    }

    /// Update a running job as it enters cleanup.
    fn step(&self, id: &str, progress: Progress) {
        self.active
            .lock()
            .unwrap()
            .insert(id.into(), Active::Processing(progress.clone()));
        self.said(id, Step::Working(progress));
    }

    /// Where the audio of `id` is in `dir`.
    fn audio(dir: &Path, id: &str) -> PathBuf {
        dir.join(format!("{id}.webm"))
    }

    /// Only reveal settled files.
    fn reveal_path(&self, id: &str) -> Result<PathBuf, String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording"));
        }
        if self.protected(id) {
            return Err(BUSY.to_string());
        }
        // Audio is the only file specific to this recording. A text-only
        // recording lives in the shared database, even after a legacy import.
        let audio = self.recording_path(id);
        match audio.symlink_metadata() {
            Ok(meta) if meta.is_file() => return Ok(audio),
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Could not locate the recording: {error}")),
        }
        let library = self.data.join(files::LIBRARY);
        if library.symlink_metadata().is_ok_and(|meta| meta.is_file())
            && recordings::exists(&self.recordings, id)?
        {
            return Ok(library);
        }
        Err("The recording’s files could not be found.".into())
    }

    pub fn unfinished(&self) -> bool {
        !self.active.lock().unwrap().is_empty() || self.has_unsaved()
    }

    pub fn begin_capture(&self, id: &str) -> Result<(), String> {
        let mut active = self.active.lock().unwrap();
        if !recordings::is_id(id)
            || active.contains_key(id)
            || self
                .recording_path(id)
                .try_exists()
                .map_err(|e| e.to_string())?
            || recordings::exists(&self.recordings, id)?
            || self.pending.lock().unwrap().contains_key(id)
        {
            return Err("Recording ID already in use.".into());
        }
        active.insert(id.into(), Active::Capturing);
        self.revision
            .fetch_add(1, std::sync::atomic::Ordering::Release);
        Ok(())
    }

    pub fn release_capture(&self, id: &str) {
        self.active.lock().unwrap().remove(id);
    }

    fn recording_path(&self, id: &str) -> PathBuf {
        Self::audio(&self.recordings, id)
    }

    /// Only cancel an opened recording. The recorder itself cleans up
    /// failed opens and refuses existing files with create_new.
    pub fn discard(&self, id: &str) -> Result<(), String> {
        let mut active = self.active.lock().unwrap();
        if !matches!(active.get(id), Some(Active::Capturing)) {
            return Err(BUSY.into());
        }
        let result = std::fs::remove_file(self.recording_path(id));
        active.remove(id);
        drop(active);
        match result {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => {
                self.changed();
                Err(format!("Recording {id} could not be deleted: {error}"))
            }
        }
    }

    /// Save the completed outcome. On failure, put text in recovery before releasing the job.
    fn file_away(&self, id: &str, mut recording: Recording, text: Option<&str>) {
        let mut previous = None;
        if let Err(message) = recordings::save(
            &self.recordings,
            id,
            &mut recording,
            text,
            recordings::Save::First(&mut previous),
        ) {
            if let Some(text) = text {
                self.pending.lock().unwrap().insert(
                    id.into(),
                    Pending {
                        result: Unsaved {
                            id: id.into(),
                            text: text.into(),
                            note: recording.clone(),
                            error: message.clone(),
                        },
                        previous,
                    },
                );
            }
            log::warn!("{message}");
        }
        self.active.lock().unwrap().remove(id);
        self.said(id, Step::Ended(recording));
    }

    pub fn has_unsaved(&self) -> bool {
        !self.pending.lock().unwrap().is_empty()
    }

    fn resolve(&self, id: &str, discard: bool) -> Result<(), String> {
        let mut pending = self.pending.lock().unwrap();
        let item = pending
            .get_mut(id)
            .ok_or("This transcript was already saved or discarded.")?;
        if !discard {
            if let Err(message) = recordings::save(
                &self.recordings,
                id,
                &mut item.result.note,
                Some(&item.result.text),
                recordings::Save::Retry(item.previous.as_ref()),
            ) {
                item.result.error = message.clone();
                return Err(message);
            }
        }
        pending.remove(id);
        drop(pending);
        self.changed();
        Ok(())
    }

    fn protected(&self, id: &str) -> bool {
        self.active.lock().unwrap().contains_key(id)
            || self.pending.lock().unwrap().contains_key(id)
    }

    /// Recover local files before any capture, retention scan or delivery.
    fn recover(&self) -> Result<(), String> {
        let audio = self.recover_audio();
        recordings::recover(&self.recordings)?;
        audio
    }

    /// Import old captures and queued jobs as ordinary audio. Hard-link
    /// first so an existing destination is never replaced. If linking
    /// fails, the original remains intact for manual recovery.
    fn recover_audio(&self) -> Result<(), String> {
        match self.working.symlink_metadata() {
            Ok(meta) if !meta.is_dir() => {
                return Err("Legacy working path is not a directory.".into())
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e.to_string()),
            _ => {}
        }
        let entries = match std::fs::read_dir(&self.working) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => {
                return Err(format!(
                    "{} could not be read: {error}",
                    self.working.display()
                ))
            }
        };
        std::fs::create_dir_all(&self.recordings)
            .map_err(|error| format!("{} could not be made: {error}", self.recordings.display()))?;
        if !self.recordings.symlink_metadata().is_ok_and(|m| m.is_dir()) {
            return Err("Recordings path is not a directory.".into());
        }
        for entry in entries.flatten() {
            if !entry.file_type().is_ok_and(|t| t.is_file()) {
                continue;
            }
            let name = entry.file_name();
            let Some(id) = name.to_str().and_then(|n| {
                n.strip_suffix(".recording.webm")
                    .or_else(|| n.strip_suffix(".webm"))
            }) else {
                continue;
            };
            if !recordings::is_id(id) {
                continue;
            }
            match std::fs::hard_link(entry.path(), self.recording_path(id)) {
                Ok(()) => {
                    if let Err(e) = std::fs::remove_file(entry.path()) {
                        log::warn!("Legacy audio {id} was imported but its source remains: {e}");
                    }
                }
                Err(e) => log::warn!("Kept {id} in working/ because import failed: {e}"),
            }
        }
        Ok(())
    }

    /// Recheck ownership at deletion time, even after a retention scan.
    fn remove_idle(
        &self,
        id: &str,
        deletions: &mut recordings::Deletions,
    ) -> Result<Option<bool>, String> {
        let active = self.active.lock().unwrap();
        if active.contains_key(id) || self.pending.lock().unwrap().contains_key(id) {
            return Ok(None);
        }
        deletions.remove(id).map(Some)
    }

    /// One confirmation, one refresh. Recheck each ID under the capture lock,
    /// releasing it between files. A refusal must not skip the next recording.
    fn delete(&self, ids: &[String]) -> Vec<String> {
        let mut failures = Vec::new();
        let mut deletions = recordings::Deletions::new(&self.recordings);
        let mut attempted = false;
        for id in ids {
            let removed = self.remove_idle(id, &mut deletions);
            attempted |= !matches!(removed, Ok(None));
            match removed {
                Ok(Some(true)) => (),
                Ok(Some(false)) => failures.push(GONE.into()),
                Ok(None) => failures.push(BUSY.into()),
                Err(message) => failures.push(message),
            }
        }
        if attempted {
            self.changed();
        }
        failures
    }

    /// The recordings made more than `keep_days` days before `now`
    /// (milliseconds since 1970): what retention deletes. Their age is read
    /// from their names, and none the worker has is among them.
    fn older(&self, keep_days: u32, now: i64) -> Result<Vec<String>, String> {
        if keep_days == 0 {
            return Err("Recordings are kept for at least one day.".to_string());
        }
        Ok(recordings::ids(&self.recordings)?
            .into_iter()
            .filter(|id| recordings::is_older(id, keep_days, now) && !self.protected(id))
            .collect())
    }

    /// How many recordings `delete_older` would delete now.
    pub fn count_older(&self, keep_days: u32, now: i64) -> Result<usize, String> {
        Ok(self.older(keep_days, now)?.len())
    }

    /// Notify once per sweep, even if a later deletion fails.
    fn delete_older(&self, keep_days: u32, now: i64) -> Result<usize, String> {
        let old = self.older(keep_days, now)?;
        let mut deletions = recordings::Deletions::new(&self.recordings);
        let result = old.iter().try_fold(0, |count, id| {
            Ok(count + usize::from(self.remove_idle(id, &mut deletions)? == Some(true)))
        });
        if !old.is_empty() {
            self.changed();
        }
        result
    }

    fn latest_text(&self) -> Result<String, String> {
        self.snapshot(|active, unsaved| {
            let latest = recordings::latest(&self.recordings, |id| hidden(id, active, &unsaved))?;
            if unsaved
                .first()
                .is_some_and(|item| latest.as_ref().is_none_or(|(id, _)| &item.id >= id))
            {
                return Err("The latest transcript is unsaved. Copy it in History.".into());
            }
            let (id, text) = latest.ok_or("There is no recording yet.")?;
            // A retry retains the previous transcript while processing.
            if active.contains_key(&id) {
                return Err("The latest recording is still being transcribed.".into());
            }
            if text.is_empty() {
                return Err("The latest recording has no text.".into());
            }
            Ok(text)
        })
    }

    /// Both History and Settings show the newest unsaved result first.
    fn unsaved(&self) -> Vec<Unsaved> {
        self.pending
            .lock()
            .unwrap()
            .values()
            .rev()
            .map(|item| item.result.clone())
            .collect()
    }

    /// Retry a read if capture, processing or recovery changed ownership during I/O.
    fn snapshot<T>(&self, read: impl Fn(&BTreeMap<String, Active>, Vec<Unsaved>) -> T) -> T {
        use std::sync::atomic::Ordering;
        loop {
            // Never block a completed dictation on reading History.
            let revision = self.revision.load(Ordering::Acquire);
            // Completion registers pending text before releasing the active ID.
            // Read ownership first so we cannot miss both during that handoff.
            let active = self.active.lock().unwrap().clone();
            let result = read(&active, self.unsaved());
            if revision == self.revision.load(Ordering::Acquire) {
                return result;
            }
        }
    }

    /// Count the same IDs as History, including audio-only rows and retries.
    fn count(&self) -> Result<usize, String> {
        self.snapshot(|active, unsaved| {
            Ok(recordings::ids(&self.recordings)?
                .iter()
                .filter(|id| !hidden(id, active, &unsaved))
                .count())
        })
    }

    fn history(&self) -> History {
        self.snapshot(|active, unsaved| match self.scan(active, &unsaved) {
            Ok(rows) => History {
                rows,
                unsaved,
                error: None,
            },
            Err(error) => History {
                rows: vec![],
                unsaved,
                error: Some(error),
            },
        })
    }

    #[cfg(test)]
    pub fn list(&self) -> Result<Vec<Listed>, String> {
        let history = self.history();
        history.error.map_or(Ok(history.rows), Err)
    }

    fn scan(
        &self,
        active: &BTreeMap<String, Active>,
        unsaved: &[Unsaved],
    ) -> Result<Vec<Listed>, String> {
        let mut rows = recordings::list(&self.recordings, |id| hidden(id, active, unsaved))?;
        for row in &mut rows {
            if let Some(Active::Processing(step)) = active.get(&row.id) {
                row.audio = false;
                row.note = Some(Step::Working(step.clone()));
            }
        }
        Ok(rows)
    }
}

/// Where the transcript went.
#[derive(Debug, Clone, PartialEq)]
pub enum Delivered {
    Manual(String),
    Preserved,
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
    /// The raw text of a recording from `with`, in `language` when one is set.
    fn transcribe(
        &self,
        id: &str,
        audio: Vec<u8>,
        dictionary: &Dictionary,
        with: Transcriber,
        language: Option<String>,
    ) -> impl Future<Output = Result<String, Unheard>> + Send;
    /// `text` cleaned up as `settings` say.
    fn clean(&self, settings: Settings, text: String) -> impl Future<Output = Cleanup> + Send;
    /// Put `text` on the clipboard, or say why it could not; then, when
    /// `may_paste` and Whispering's own window is not in front, press the
    /// paste keys.
    fn deliver(
        &self,
        text: &str,
        may_paste: bool,
        destination: Option<paste::Destination>,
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

/// FIFO, including retries. Startup never infers work from a filename.
pub async fn run<H: Hands>(
    folder: Arc<Folder>,
    hands: Arc<H>,
    mut work: mpsc::UnboundedReceiver<Job>,
) {
    sweep(&folder, &hands).await;
    while let Some(job) = work.recv().await {
        settle(&folder, &hands, job).await;
    }
}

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

async fn settle<H: Hands>(folder: &Arc<Folder>, hands: &Arc<H>, mut job: Job) {
    let transcript = match &mut job.output {
        Output::Clipboard(_) => None,
        Output::Command(reply) => reply.take(),
    };
    let (id, duration_ms) = (job.id.clone(), job.duration_ms);
    let finishing = tauri::async_runtime::spawn(finish(folder.clone(), hands.clone(), job));
    let (recording, text) = finishing.await.unwrap_or_else(|error| {
        let failed = Recording::Failed {
            duration_ms,
            original: None,
            problem: Problem::NotTranscribed,
            reason: format!("Transcription stopped: {error}"),
        };
        (failed, None)
    });
    let response = transcript.map(|reply| (reply, command_error(&recording)));
    folder.file_away(&id, recording, text.as_deref());
    if let Some((reply, error)) = response {
        let result = match text.filter(|words| !words.trim().is_empty()) {
            Some(text) => Ok(Review {
                text,
                warning: error,
            }),
            None => Err(error.unwrap_or_else(|| "No speech detected.".to_string())),
        };
        let _ = reply.send(result);
    }
}

/// A script may act on every word it receives. Keep partial or uncleaned
/// text in History for review instead of sending it down the pipe.
fn command_error(recording: &Recording) -> Option<String> {
    match recording {
        Recording::Transcribed { problem: None, .. } => None,
        Recording::Failed { reason, .. } => Some(reason.clone()),
        Recording::Kept {
            problem: Problem::NoSpeech,
            ..
        } => Some("No speech detected.".into()),
        Recording::Kept {
            problem: Problem::NoTranscriber,
            ..
        } => Some("Choose a transcriber in Whispering.".into()),
        Recording::Transcribed {
            problem: Some(Problem::NotCleaned),
            ..
        } => Some("Cleanup failed. Review the transcript in History.".into()),
        _ => Some("Recording interrupted. Review it in History.".into()),
    }
}

/// Only the worker reads audio for inference.
fn read_recording(folder: &Folder, id: &str) -> Result<(Vec<u8>, Dictionary), String> {
    if !recordings::is_id(id) {
        return Err(format!("{id:?} is not a recording"));
    }
    let audio = std::fs::read(folder.recording_path(id)).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "This recording's audio is gone.".to_string()
        } else {
            format!("This recording's audio could not be read: {error}")
        }
    })?;
    Ok((audio, Dictionary::read(&folder.data)))
}

/// Return the outcome and any new text. A retry without new text keeps both transcript versions.
async fn finish<H: Hands>(
    folder: Arc<Folder>,
    hands: Arc<H>,
    job: Job,
) -> (Recording, Option<String>) {
    let Job {
        id,
        duration_ms,
        ended,
        settings,
        output,
    } = job;
    // Settings that cannot be read transcribe nothing, rather than guess.
    let settings = match settings {
        Ok(settings) => settings,
        Err(reason) => {
            let failed = Recording::Failed {
                duration_ms,
                original: None,
                problem: Problem::NotTranscribed,
                reason,
            };
            return (failed, None);
        }
    };
    let Some(transcriber) = settings.transcriber() else {
        let kept = Recording::Kept {
            duration_ms,
            original: None,
            problem: ended.map_or(Problem::NoTranscriber, Problem::from),
            reason: None,
        };
        return (kept, None);
    };
    let reading = {
        let folder = folder.clone();
        let id = id.clone();
        files::blocking(move || read_recording(&folder, &id)).await
    };
    let (audio, dictionary) = match reading {
        Ok(input) => input,
        Err(reason) => {
            return (
                Recording::Failed {
                    duration_ms,
                    original: None,
                    problem: Problem::NotTranscribed,
                    reason,
                },
                None,
            )
        }
    };
    let language = Some(settings.transcription_language.clone()).filter(|s| !s.is_empty());
    let original = match hands
        .transcribe(&id, audio, &dictionary, transcriber, language)
        .await
    {
        Ok(text) => text,
        Err(Unheard { problem, message }) => {
            let failed = Recording::Failed {
                duration_ms,
                original: None,
                problem,
                reason: message,
            };
            return (failed, None);
        }
    };
    if original.is_empty() {
        let kept = Recording::Kept {
            duration_ms,
            original: None,
            problem: ended.map_or(Problem::NoSpeech, Problem::from),
            reason: None,
        };
        return (kept, None);
    }

    if cleanup::will_clean(&settings, &original) {
        folder.step(&id, Progress::Cleaning { duration_ms });
    }
    let may_paste = settings.output_paste;
    let cleaned = hands.clean(settings, original.clone()).await;
    let (chosen, not_cleaned) = match &cleaned {
        Cleanup::Cleaned { text } => (text, None),
        Cleanup::Skipped => (&original, None),
        Cleanup::NotCleaned { reason } => (&original, Some(reason.clone())),
    };
    let text = dictionary.replace(chosen);
    // Once the new text comes back it replaces the old, whatever comes after.
    let Output::Clipboard(destination) = output else {
        let problem = ended
            .map(Problem::from)
            .or_else(|| not_cleaned.as_ref().map(|_| Problem::NotCleaned));
        let recording = Recording::Transcribed {
            duration_ms,
            original: (original != text).then_some(original),
            problem,
            reason: not_cleaned,
        };
        return (recording, Some(text));
    };
    let delivery = hands.deliver(&text, may_paste, destination).await;
    let recording = delivered(duration_ms, ended, &original, &text, not_cleaned, delivery);
    (recording, Some(text))
}

/// What became of the new text, even if the clipboard refused it. It carries one problem,
/// the first that happened: the microphone ending the recording, then
/// cleanup, then the paste. `original` is kept when the text is no longer
/// the transcriber's own words.
fn delivered(
    duration_ms: u32,
    ended: Option<Ended>,
    original: &str,
    text: &str,
    not_cleaned: Option<String>,
    delivery: Result<Delivered, String>,
) -> Recording {
    let original = (original != text).then(|| original.to_string());
    let went = match delivery {
        Ok(went) => went,
        Err(reason) => {
            return Recording::Failed {
                duration_ms,
                original,
                problem: Problem::NotCopied,
                reason,
            }
        }
    };
    let pasted = went == Delivered::Pasted;
    let preserved = went == Delivered::Preserved;
    let (problem, reason) = match (ended, not_cleaned, went) {
        (Some(ended), _, _) => (Some(ended.into()), None),
        (None, Some(reason), _) => (Some(Problem::NotCleaned), Some(reason)),
        (None, None, Delivered::Manual(reason)) => (None, Some(reason)),
        (None, None, Delivered::Preserved) => (None, Some("Open History to copy.".into())),
        (None, None, Delivered::NotPasted(reason)) => (Some(Problem::NotPasted), Some(reason)),
        (None, None, _) => (None, None),
    };
    if preserved {
        return Recording::Transcribed {
            duration_ms,
            original,
            problem,
            reason,
        };
    }
    if pasted {
        return Recording::Pasted {
            duration_ms,
            original,
            problem,
            reason,
        };
    }
    Recording::Copied {
        duration_ms,
        original,
        problem,
        reason,
    }
}

/// The active recordings and their in-memory job queue.
#[derive(Clone)]
pub struct Worker {
    pub folder: Arc<Folder>,
    pub work: mpsc::UnboundedSender<Job>,
}

enum Request {
    Stop,
    Retry,
}

impl Worker {
    fn enqueue(&self, job: Job, request: Request) -> Result<(), String> {
        let id = job.id.clone();
        let progress = Progress::Transcribing {
            duration_ms: job.duration_ms,
        };
        {
            let mut active = self.folder.active.lock().unwrap();
            match (request, active.get(&id)) {
                (Request::Stop, Some(Active::Capturing)) => (),
                (Request::Stop, _) | (Request::Retry, Some(Active::Capturing)) => {
                    return Err(BUSY.into())
                }
                (Request::Retry, Some(Active::Processing(_))) => return Ok(()),
                (Request::Retry, None) if self.folder.pending.lock().unwrap().contains_key(&id) => {
                    return Ok(())
                }
                (Request::Retry, None) => (),
            }
            if !self.folder.recording_path(&id).is_file() {
                active.remove(&id);
                return Err(NO_AUDIO.into());
            }
            active.insert(id.clone(), Active::Processing(progress.clone()));
        }
        self.folder.said(&id, Step::Working(progress));
        if self.work.send(job).is_err() {
            self.folder.active.lock().unwrap().remove(&id);
            self.folder.changed();
            return Err("Processing stopped. Open History and choose Transcribe.".into());
        }
        Ok(())
    }

    pub fn hand_over(
        &self,
        id: &str,
        duration_ms: u32,
        ended: Option<Ended>,
        settings: Result<Settings, String>,
        transcript: Option<Transcript>,
        destination: Option<paste::Destination>,
    ) -> Result<(), String> {
        self.enqueue(
            Job {
                output: transcript.map_or(Output::Clipboard(destination), |reply| {
                    Output::Command(Some(reply))
                }),
                id: id.to_string(),
                duration_ms,
                ended,
                settings,
            },
            Request::Stop,
        )
    }

    /// An explicit retry has no paste destination. Reserve the ID under
    /// the same lock used by capture, delete and retention.
    pub fn again(&self, id: &str, settings: Result<Settings, String>) -> Result<(), String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording's id"));
        }
        let duration_ms = match recordings::read(&self.folder.recordings, id) {
            Ok(Some((recording, _))) => recording.duration_ms(),
            _ => 0,
        };
        self.enqueue(
            Job {
                output: Output::Clipboard(None),
                id: id.to_string(),
                duration_ms,
                ended: None,
                settings: settings.map(|settings| Settings {
                    output_paste: false,
                    ..settings
                }),
            },
            Request::Retry,
        )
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
        _id: &str,
        audio: Vec<u8>,
        dictionary: &Dictionary,
        with: Transcriber,
        language: Option<String>,
    ) -> impl Future<Output = Result<String, Unheard>> + Send {
        let app = self.app.clone();
        async move {
            match with {
                // No timeout: a model running here cannot be stopped part way,
                // and the next recording waits for it.
                Transcriber::Local { model } => {
                    local::transcribe_local(
                        app,
                        audio,
                        dictionary.terms().to_vec(),
                        model,
                        language,
                    )
                    .await
                }
                // The request has its own timeout (`servers::TIMEOUT`).
                Transcriber::Server { base_url, model } => servers::transcribe(
                    app,
                    audio,
                    dictionary.hint_prompt(),
                    base_url,
                    model,
                    language,
                )
                .await
                .map_err(Unheard::from),
            }
        }
    }

    fn clean(&self, settings: Settings, text: String) -> impl Future<Output = Cleanup> + Send {
        let app_read = self.app.clone();
        let data_read = self.data.clone();
        let app_fail = self.app.clone();
        let data_fail = self.data.clone();
        let auth_check = self
            .app
            .state::<crate::epicenter::EpicenterAuth>()
            .inner()
            .clone();
        let auth_fail = auth_check.clone();
        let is_epicenter = settings.cleanup_provider == crate::settings::CleanupProvider::Epicenter;
        async move {
            // Skip uploading transcripts for the rest of the UTC day once daily limit is hit.
            let generation = auth_check.flow_generation();
            if is_epicenter
                && cleanup::will_clean(&settings, &text)
                && auth_check.is_intelligence_rate_limited_today()
            {
                return Cleanup::NotCleaned {
                    reason: "Daily Epicenter Intelligence limit reached. Resumes tomorrow (UTC)."
                        .to_string(),
                };
            }
            cleanup::clean_with(
                data_read.clone(),
                settings,
                text,
                move |lookup| match lookup {
                    cleanup::KeyLookup::EpicenterIntelligence => {
                        // Read the grant and its secret together. If a connection is
                        // changing, deliver the original words without waiting.
                        let _guard = auth_check.io_lock().try_lock().map_err(|_| {
                            "Epicenter connection is busy. Skipped cleanup.".to_string()
                        })?;
                        if generation != auth_check.flow_generation() {
                            return Err("Epicenter connection changed. Skipped cleanup.".into());
                        }
                        if !crate::epicenter::is_intelligence_active(&data_read) {
                            return Ok(None);
                        }
                        keys::read_named(
                            &app_read,
                            crate::epicenter::Capability::Intelligence.keychain_key(),
                        )
                    }
                    cleanup::KeyLookup::ServerOrigin(base_url) => keys::read(&app_read, base_url),
                },
                move |failure| match failure {
                    cleanup::EpicenterFailure::Auth { token, next_state } => {
                        crate::epicenter::record_grant_failure(
                            app_fail,
                            data_fail,
                            crate::epicenter::Capability::Intelligence,
                            token,
                            next_state,
                        );
                    }
                    cleanup::EpicenterFailure::RateLimited => {
                        auth_fail.mark_intelligence_rate_limited_today(generation);
                    }
                },
            )
            .await
        }
    }

    fn deliver(
        &self,
        text: &str,
        may_paste: bool,
        destination: Option<paste::Destination>,
    ) -> impl Future<Output = Result<Delivered, String>> + Send {
        async move {
            if let Some(target) = &destination {
                if !target.may_copy()? {
                    return Ok(Delivered::Preserved);
                }
            }
            self.app
                .clipboard()
                .write_text(text.to_string())
                .map_err(|error| format!("The clipboard refused the text: {error}"))?;
            let Some(target) = destination.filter(|_| may_paste) else {
                return Ok(Delivered::Copied);
            };
            let version = paste::clipboard_version();
            if !self
                .app
                .get_webview_window(crate::WINDOW)
                .is_some_and(|window| matches!(window.is_focused(), Ok(false)))
            {
                return Ok(Delivered::Copied);
            }
            Ok(match paste::paste(&target, version) {
                Ok(()) => Delivered::Pasted,
                Err(paste::Skip::Preserve) => Delivered::Preserved,
                Err(paste::Skip::Unavailable(reason)) => return Err(reason),
                Err(_) if !target.check_version(version)? => Delivered::Preserved,
                Err(paste::Skip::Manual(reason)) => Delivered::Manual(reason),
                Err(paste::Skip::Failed(reason)) => Delivered::NotPasted(reason),
            })
        }
    }

    fn settings(&self) -> Result<Settings, String> {
        Settings::read(&self.data)
    }
}

/// Import legacy audio once, without enqueuing any work.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> Result<Worker, String> {
    let emitter = app.clone();
    let data = files::data_dir(app)?;
    let folder = Arc::new(Folder::new(
        &data,
        Box::new(move |changed| {
            let _ = emitter.emit(RECORDINGS_CHANGED, changed);
        }),
    ));
    if let Err(message) = folder.recover() {
        log::warn!("Whispering could not recover the entire recording library: {message}");
    }
    let (work, queue) = mpsc::unbounded_channel();
    let worker = Worker {
        folder: folder.clone(),
        work,
    };
    app.manage(worker.clone());
    let hands = Arc::new(Desktop {
        app: app.clone(),
        data,
    });
    tauri::async_runtime::spawn(run(folder, hands, queue));
    Ok(worker)
}

/// Run `work` on the folder off the async threads.
async fn on_folder<T: Send + 'static>(
    worker: &State<'_, Worker>,
    work: impl FnOnce(&Folder) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let folder = worker.folder.clone();
    files::blocking(move || work(&folder)).await
}

/// Queue the selection in order with the settings of this click. Return each refusal.
#[tauri::command]
#[specta::specta]
pub async fn recordings_transcribe(
    worker: State<'_, Worker>,
    ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let worker = worker.inner().clone();
    files::blocking(move || {
        let settings = Settings::read(&worker.folder.data);
        Ok(ids
            .iter()
            .filter_map(|id| worker.again(id, settings.clone()).err())
            .collect())
    })
    .await
}

/// Recovery is independent of disk enumeration and never sent over the event bus.
#[tauri::command]
#[specta::specta]
pub async fn unsaved_list(worker: State<'_, Worker>) -> Result<Vec<Unsaved>, String> {
    on_folder(&worker, |folder| Ok(folder.unsaved())).await
}

#[tauri::command]
#[specta::specta]
pub async fn unsaved_resolve<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
    id: String,
    discard: bool,
) -> Result<(), String> {
    let resolved = on_folder(&worker, move |folder| {
        folder.resolve(&id, discard)?;
        Ok(id)
    })
    .await?;
    let _ = app.emit(UNSAVED_RESOLVED, resolved);
    Ok(())
}

/// Every recording, oldest first, with its time, current status, text and
/// whether its audio is there; one the worker has is listed as
/// transcribing.
#[tauri::command]
#[specta::specta]
pub async fn recordings_list(worker: State<'_, Worker>) -> Result<History, String> {
    on_folder(&worker, |folder| Ok(folder.history())).await
}

/// Storage needs a count, not the contents of every transcript.
#[tauri::command]
#[specta::specta]
pub async fn recordings_count(worker: State<'_, Worker>) -> Result<usize, String> {
    on_folder(&worker, Folder::count).await
}

/// Copy the newest recording's text, or say why there is none to copy.
#[tauri::command]
#[specta::specta]
pub async fn recording_copy_latest<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
) -> Result<(), String> {
    let text = on_folder(&worker, Folder::latest_text).await?;
    app.clipboard()
        .write_text(text)
        .map_err(|error| error.to_string())
}

/// Select the audio or, for a text-only recording, the database in the system file manager.
#[tauri::command]
#[specta::specta]
pub async fn recording_reveal(worker: State<'_, Worker>, id: String) -> Result<(), String> {
    on_folder(&worker, move |folder| {
        let path = folder.reveal_path(&id)?;
        tauri_plugin_opener::reveal_item_in_dir(path).map_err(|error| error.to_string())
    })
    .await
}

/// Correct a saved transcript without running a model or changing the clipboard.
#[tauri::command]
#[specta::specta]
pub async fn recording_correct(
    worker: State<'_, Worker>,
    id: String,
    base: String,
    text: String,
) -> Result<(), String> {
    on_folder(&worker, move |folder| {
        {
            let active = folder.active.lock().unwrap();
            if active.contains_key(&id) || folder.pending.lock().unwrap().contains_key(&id) {
                return Err(BUSY.into());
            }
            recordings::correct(&folder.recordings, &id, &base, &text)?;
        }
        folder.changed();
        Ok(())
    })
    .await
}

/// Delete the selected recordings and audio. Return failures in request order.
#[tauri::command]
#[specta::specta]
pub async fn recordings_delete(
    worker: State<'_, Worker>,
    ids: Vec<String>,
) -> Result<Vec<String>, String> {
    on_folder(&worker, move |folder| Ok(folder.delete(&ids))).await
}

/// Delete old recordings except active and unsaved ones. Return the count.
#[tauri::command]
#[specta::specta]
pub async fn recordings_delete_older(
    worker: State<'_, Worker>,
    keep_days: u32,
) -> Result<u32, String> {
    let now = now_ms();
    let deleted = on_folder(&worker, move |folder| folder.delete_older(keep_days, now)).await?;
    Ok(deleted as u32)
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
    use std::sync::Mutex;
    use std::time::Duration;

    use super::*;

    use std::collections::HashMap;

    const SAID: &str = "remind me to send the invoice b4 friday";
    const DAY: i64 = 86_400_000;
    /// A recording made long before any test runs, whatever the date.
    const ANCIENT: &str = "1970-01-02T00-00-00-000Z-ancient1";

    /// What the fake does when asked to transcribe one source.
    type Step = Arc<dyn Fn() -> Result<String, Unheard> + Send + Sync>;

    /// The worker's hands, standing in for the servers, clipboard, window
    /// and settings file.
    #[derive(Default)]
    pub(crate) struct Fake {
        /// What each recording is heard as; `SAID` by default.
        heard: Mutex<HashMap<String, Step>>,
        /// How long each transcription takes.
        slow: Mutex<HashMap<String, Duration>>,
        // Only set by the isolated Rust ↔ Miniflare integration test.
        cloud_fixture: Option<std::path::PathBuf>,
        /// What cleanup answers; skipped by default.
        cleaned: Mutex<Option<Box<dyn Fn() -> Cleanup + Send + Sync>>>,
        /// What delivery answers; copied by default.
        pub(crate) delivers: Mutex<Option<Result<Delivered, String>>>,
        /// What `settings.json` holds now, or why it cannot be read; the
        /// defaults by default.
        settings: Mutex<Option<Result<Settings, String>>>,
        /// What happened, in order.
        log: Arc<Mutex<Vec<String>>>,
    }

    impl Fake {
        pub(crate) fn hear(
            &self,
            source: &str,
            step: impl Fn() -> Result<String, Unheard> + Send + Sync + 'static,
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

    fn said(text: &str) -> Result<String, Unheard> {
        Ok(text.to_string())
    }

    impl Hands for Fake {
        fn transcribe(
            &self,
            key: &str,
            _audio: Vec<u8>,
            _dictionary: &Dictionary,
            _with: Transcriber,
            _language: Option<String>,
        ) -> impl Future<Output = Result<String, Unheard>> + Send {
            self.note(format!("transcribe {key}"));
            let slow = self.slow.lock().unwrap().get(key).copied();
            // Taken out of the lock first, so a step that panics poisons nothing.
            let step = self.heard.lock().unwrap().get(key).cloned();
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
            async move {
                if let Some(dir) = self.cloud_fixture.clone() {
                    return cleanup::clean_with(
                        dir.clone(),
                        _settings,
                        _text,
                        move |lookup| {
                            assert_eq!(lookup, cleanup::KeyLookup::EpicenterIntelligence);
                            assert!(crate::epicenter::is_intelligence_active(&dir));
                            Ok(Some(std::fs::read_to_string(dir.join("fake-key")).unwrap()))
                        },
                        |_| {},
                    )
                    .await;
                }
                self.cleaned
                    .lock()
                    .unwrap()
                    .as_ref()
                    .map_or(Cleanup::Skipped, |clean| clean())
            }
        }

        fn deliver(
            &self,
            text: &str,
            may_paste: bool,
            _destination: Option<paste::Destination>,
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
            self.settings
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_else(|| Ok(Settings::default()))
        }
    }

    /// The folders in a fresh temporary directory, with the hands, and a
    /// worker whose channel holds what is sent until the next run.
    struct World {
        _dir: tempfile::TempDir,
        folder: Arc<Folder>,
        hands: Arc<Fake>,
        worker: Worker,
        sent: Mutex<mpsc::UnboundedReceiver<Job>>,
    }

    fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let hands = Arc::new(Fake::default());
        let log = hands.log.clone();
        let folder = Folder::new(
            dir.path(),
            Box::new(move |changed| {
                // A step says whose it is and what it is.
                let said = match changed {
                    Some(RecordingChanged { id, note, .. }) => {
                        format!("changed {id}: {}", serde_json::json!(note)["status"])
                    }
                    None => "changed".to_string(),
                };
                log.lock().unwrap().push(said);
            }),
        );
        std::fs::create_dir_all(&folder.recordings).unwrap();
        std::fs::create_dir_all(&folder.working).unwrap();
        let folder = Arc::new(folder);
        let (work, sent) = mpsc::unbounded_channel();
        World {
            worker: Worker {
                folder: folder.clone(),
                work,
            },
            sent: Mutex::new(sent),
            folder,
            _dir: dir,
            hands,
        }
    }

    impl World {
        fn recordings(&self) -> &Path {
            &self.folder.recordings
        }

        fn working(&self) -> &Path {
            &self.folder.working
        }

        /// Every file in both folders, as `recordings/<name>` or
        /// `working/<name>`, sorted.
        fn files(&self) -> Vec<String> {
            let mut names = Vec::new();
            for (dir, prefix) in [
                (self.recordings(), "recordings"),
                (self.working(), "working"),
            ] {
                for entry in std::fs::read_dir(dir).unwrap() {
                    let name = entry.unwrap().file_name();
                    names.push(format!("{prefix}/{}", name.to_string_lossy()));
                }
            }
            names.sort();
            names
        }

        /// A recording `id` the microphone has just stopped. Its audio stays in place.
        fn recorded(&self, id: &str) -> Job {
            // Some save-failure tests have already blocked the database path.
            self.folder
                .active
                .lock()
                .unwrap()
                .insert(id.into(), Active::Capturing);
            std::fs::write(self.folder.recording_path(id), "audio").unwrap();
            job(id, Settings::default())
        }

        /// Hand `job` over, as the microphone does.
        fn hand_over(&self, job: Job) -> Result<(), String> {
            self.worker.hand_over(
                &job.id,
                job.duration_ms,
                job.ended,
                job.settings,
                match job.output {
                    Output::Clipboard(_) => None,
                    Output::Command(reply) => reply,
                },
                None,
            )
        }

        /// IDs queued in memory.
        fn sent(&self) -> Vec<String> {
            let mut sent = self.sent.lock().unwrap();
            let mut held = Vec::new();
            while let Ok(work) = sent.try_recv() {
                held.push(work);
            }
            let said = held.iter().map(|job| job.id.clone()).collect();
            for work in held {
                self.worker.work.send(work).unwrap();
            }
            said
        }

        /// The saved outcome and transcript of `id`.
        fn note(&self, id: &str) -> Option<(Recording, String)> {
            recordings::read(self.recordings(), id).unwrap()
        }

        fn run(&self) {
            let (send, queue) = mpsc::unbounded_channel();
            let mut sent = self.sent.lock().unwrap();
            while let Ok(next) = sent.try_recv() {
                send.send(next).unwrap();
            }
            drop((send, sent));
            tauri::async_runtime::block_on(run(self.folder.clone(), self.hands.clone(), queue));
        }

        /// Hand `job` over and run the worker until it is done.
        fn finish(&self, job: Job) {
            self.hand_over(job).unwrap();
            self.run();
        }
    }

    fn job(id: &str, settings: Settings) -> Job {
        Job {
            output: Output::Clipboard(None),
            id: id.to_string(),
            duration_ms: 4200,
            ended: None,
            settings: Ok(settings),
        }
    }

    fn copied(original: Option<&str>, problem: Option<Problem>, reason: Option<&str>) -> Recording {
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

    /// How the list shows `id` while the worker has it.
    fn transcribing(id: &str, duration_ms: u32, text: &str) -> Listed {
        Listed {
            id: id.into(),
            at: None,
            note: Some(super::Step::Working(Progress::Transcribing { duration_ms })),
            text: text.into(),
            audio: false,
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
    fn stop_enqueues_one_job_without_moving_audio() {
        let world = world();
        let stopped = world.recorded("a");
        assert!(world.folder.list().unwrap().is_empty());
        assert!(world.folder.unfinished());
        assert_eq!(world.files(), ["recordings/a.webm"]);
        world.hand_over(stopped).unwrap();
        assert_eq!(world.files(), ["recordings/a.webm"]);
        assert_eq!(world.folder.list().unwrap(), [transcribing("a", 4200, "")]);
        assert!(world.hand_over(job("b", Settings::default())).is_err());
        assert_eq!(world.sent(), ["a"]);
        world.run();
        assert!(!world.folder.unfinished());
    }

    #[test]
    fn a_closed_queue_releases_audio_for_manual_retry() {
        let world = world();
        world.sent.lock().unwrap().close();
        assert!(world.hand_over(world.recorded("a")).is_err());
        assert!(!world.folder.unfinished());
        assert!(world.folder.list().unwrap()[0].audio);
        assert!(world.hands.steps().is_empty());
    }

    #[test]
    fn a_command_gets_an_error_when_its_audio_cannot_be_found_after_handover() {
        for broken_folder in [false, true] {
            let world = world();
            let mut job = world.recorded("waiting-cli");
            let (send, mut result) = tokio::sync::oneshot::channel();
            job.output = Output::Command(Some(send));
            world.hand_over(job).unwrap();
            let saved = world._dir.path().join("moved");
            std::fs::rename(world.recordings(), &saved).unwrap();
            if broken_folder {
                std::fs::write(world.recordings(), "not a directory").unwrap();
            }
            world.run();
            // A dropped sender is not an answer. An idle worker would
            // otherwise keep the channel open until another press.
            let error = result.try_recv().unwrap().unwrap_err();
            assert!(error.contains(if broken_folder {
                "could not be read"
            } else {
                "audio is gone"
            }));
            assert!(saved.join("waiting-cli.webm").exists());
            assert!(world.hands.steps().is_empty());
        }
    }

    #[test]
    fn failed_cleanup_leaves_the_command_text_for_review_only() {
        let world = world();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(|| Cleanup::NotCleaned {
            reason: "offline".into(),
        }));
        let mut job = world.recorded("test-cli");
        let (send, mut result) = tokio::sync::oneshot::channel();
        job.output = Output::Command(Some(send));
        world.finish(job);
        let review = result.try_recv().unwrap().unwrap();
        assert_eq!(review.text, SAID);
        assert!(review.for_script().unwrap_err().contains("Cleanup failed"));
        assert_eq!(world.note("test-cli").unwrap().1, SAID);
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn command_reply_survives_a_failed_save_without_clipboard_delivery() {
        let world = world();
        let blocked = world.folder.data.join(files::LIBRARY);
        std::fs::create_dir(&blocked).unwrap();
        let mut job = world.recorded("test-cli");
        let (send, mut result) = tokio::sync::oneshot::channel();
        job.output = Output::Command(Some(send));
        world.finish(job);
        assert_eq!(
            result.try_recv().unwrap().unwrap().for_script(),
            Ok(SAID.into())
        );
        assert!(world.folder.has_unsaved());
        std::fs::remove_dir(&blocked).unwrap();
        assert!(world.folder.latest_text().is_err());
        world.folder.resolve("test-cli", false).unwrap();
        assert_eq!(world.hands.steps(), ["transcribe test-cli"]);
    }

    #[test]
    fn recovering_a_command_never_copies_to_the_clipboard() {
        let world = world();
        std::fs::write(world.working().join("orphan-cli.webm"), "audio").unwrap();
        world.folder.recover().unwrap();
        world.run();
        assert!(world.hands.steps().is_empty());
        assert_eq!(world.files(), ["recordings/orphan-cli.webm"]);
    }

    #[test]
    fn a_new_recording_is_transcribed_delivered_and_lands_in_recordings() {
        let world = world();
        *world.hands.delivers.lock().unwrap() = Some(Ok(Delivered::Pasted));
        let mut job = world.recorded("a");
        job.settings = Ok(pasting());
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
        assert_eq!(world.files(), ["recordings/a.webm"]);
        assert_eq!(
            world.hands.log(),
            [
                "changed a: \"transcribing\"",
                "transcribe a",
                &format!("deliver {SAID}, may paste"),
                "changed a: \"pasted\"",
            ]
        );
    }

    #[test]
    fn recordings_are_finished_one_at_a_time_in_request_order() {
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
        // The queue follows Stop order, independent of the filenames.
        let (first, second) = (world.recorded("a"), world.recorded("b"));
        world.hand_over(first).unwrap();
        world.hand_over(second).unwrap();
        world.run();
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
    fn capturing_protects_audio_from_retry_delete_and_retention() {
        let world = world();
        world.folder.begin_capture(ANCIENT).unwrap();
        std::fs::write(world.folder.recording_path(ANCIENT), "growing").unwrap();
        assert!(world.worker.again(ANCIENT, Ok(pasting())).is_err());
        assert_eq!(world.folder.delete(&[ANCIENT.into()]), [BUSY]);
        assert_eq!(world.folder.delete_older(1, 10 * DAY), Ok(0));
        assert_eq!(world.folder.count(), Ok(0));
        assert!(world.folder.list().unwrap().is_empty());
        world.run();
        assert!(world.hands.steps().is_empty());
        world.folder.discard(ANCIENT).unwrap();
        assert!(world.files().is_empty());
        assert!(!world.folder.unfinished());
    }

    #[test]
    fn server_and_local_errors_name_what_settings_can_repair() {
        use crate::servers::ServerError;
        let message = || "said".to_string();
        let problem = |unheard: Unheard| unheard.problem;
        assert_eq!(
            problem(
                ServerError::Unauthorized {
                    status: 401,
                    code: None,
                    message: message(),
                }
                .into(),
            ),
            Problem::NoKey
        );
        assert_eq!(
            problem(ServerError::Unreachable { message: message() }.into()),
            Problem::NotTranscribed
        );
        assert_eq!(
            problem(TranscriptionError::ModelUnavailable { message: message() }.into()),
            Problem::NoModel
        );
        assert_eq!(
            Unheard::from(TranscriptionError::ModelLoadError { message: message() }),
            Unheard {
                problem: Problem::NotTranscribed,
                message: message()
            }
        );
    }

    #[test]
    fn cleanup_is_said_as_a_step_never_written_and_the_cleaned_text_keeps_the_original() {
        let world = world();
        let working = world.recordings().to_path_buf();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seeing = seen.clone();
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(move || {
            *seeing.lock().unwrap() = std::fs::read_dir(&working)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            Cleanup::Cleaned {
                text: "Remind me to send the invoice before Friday.".into(),
            }
        }));
        let mut job = world.recorded("a");
        job.settings = Ok(Settings {
            cleanup_provider: crate::settings::CleanupProvider::Server,
            cleanup_model: "llama".into(),
            cleanup_base_url: "http://localhost:1/v1".into(),
            ..Settings::default()
        });
        world.finish(job);
        // Nothing but the audio while cleanup runs.
        assert_eq!(*seen.lock().unwrap(), ["a.webm"]);
        assert_eq!(
            world.hands.log(),
            [
                "changed a: \"transcribing\"",
                "transcribe a",
                "changed a: \"cleaning\"",
                "deliver Remind me to send the invoice before Friday.",
                "changed a: \"copied\"",
            ]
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
    fn the_first_problem_wins_the_microphone_then_cleanup_then_the_paste() {
        let refused = || Ok(Delivered::NotPasted("No Accessibility.".to_string()));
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
                problem: Some(Problem::MicrophoneStopped),
                reason: None
            }
        );
        assert_eq!(
            delivered(1, None, "a", "A.", Some("slow".into()), refused()),
            Recording::Copied {
                duration_ms: 1,
                original: Some("a".into()),
                problem: Some(Problem::NotCleaned),
                reason: Some("slow".into())
            }
        );
        assert_eq!(
            delivered(1, None, "a", "a", None, refused()),
            Recording::Copied {
                duration_ms: 1,
                original: None,
                problem: Some(Problem::NotPasted),
                reason: Some("No Accessibility.".into())
            }
        );
        assert_eq!(
            delivered(
                1,
                None,
                "a",
                "a",
                Some("slow".into()),
                Ok(Delivered::Pasted)
            ),
            Recording::Pasted {
                duration_ms: 1,
                original: None,
                problem: Some(Problem::NotCleaned),
                reason: Some("slow".into())
            }
        );
    }

    #[test]
    fn what_cleanup_or_delivery_could_not_do_is_in_the_note_with_the_text() {
        let not_cleaned = || Cleanup::NotCleaned {
            reason: "Cleanup answered like a chat.".into(),
        };
        let cases: [(
            &str,
            Option<fn() -> Cleanup>,
            Option<Result<Delivered, String>>,
            Recording,
        ); 3] = [
            (
                "a paste that cannot land",
                None,
                Some(Ok(Delivered::NotPasted(
                    "macOS has not allowed pasting.".into(),
                ))),
                copied(
                    None,
                    Some(Problem::NotPasted),
                    Some("macOS has not allowed pasting."),
                ),
            ),
            (
                "cleanup that could not clean",
                Some(not_cleaned),
                None,
                copied(
                    None,
                    Some(Problem::NotCleaned),
                    Some("Cleanup answered like a chat."),
                ),
            ),
            (
                "a clipboard that refuses",
                None,
                Some(Err("The clipboard is busy".into())),
                Recording::Failed {
                    duration_ms: 4200,
                    original: None,
                    problem: Problem::NotCopied,
                    reason: "The clipboard is busy".into(),
                },
            ),
        ];
        for (case, cleanup, delivers, expected) in cases {
            let world = world();
            if let Some(cleanup) = cleanup {
                *world.hands.cleaned.lock().unwrap() = Some(Box::new(cleanup));
            }
            *world.hands.delivers.lock().unwrap() = delivers;
            world.finish(world.recorded("a"));
            assert_eq!(world.note("a"), Some((expected, SAID.into())), "{case}");
        }
    }

    #[test]
    fn audio_with_nothing_to_transcribe_with_or_nothing_said_is_kept_and_why() {
        let cases = [
            (
                "no transcriber",
                no_transcriber(),
                None,
                SAID,
                Problem::NoTranscriber,
            ),
            (
                "nothing said",
                Settings::default(),
                None,
                "",
                Problem::NoSpeech,
            ),
            (
                "a microphone that ended with nothing said",
                Settings::default(),
                Some(Ended::DiskFull),
                "",
                Problem::DiskFull,
            ),
        ];
        for (case, settings, ended, heard, problem) in cases {
            let world = world();
            world.hands.hear("a", move || said(heard));
            let mut job = world.recorded("a");
            job.settings = Ok(settings);
            job.ended = ended;
            world.finish(job);
            assert_eq!(
                world.note("a").unwrap().0,
                Recording::Kept {
                    duration_ms: 4200,
                    original: None,
                    problem,
                    reason: None
                },
                "{case}"
            );
            assert!(world.hands.delivered_nothing(), "{case}");
        }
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
                original: None,
                problem: Problem::NotTranscribed,
                reason: unreadable.into()
            }
        );
        assert_eq!(world.hands.steps(), Vec::<String>::new());
    }

    #[test]
    fn a_step_that_panics_still_files_the_recording_away_as_failed() {
        let world = world();
        world.hands.hear("a", || panic!("the model crashed"));
        world.finish(world.recorded("a"));
        let (recording, _) = world.note("a").unwrap();
        assert!(
            matches!(&recording, Recording::Failed { problem: Problem::NotTranscribed, reason, .. } if reason.starts_with("Transcription stopped")),
            "{recording:?}"
        );
        assert_eq!(world.files(), ["recordings/a.webm"]);
    }

    /// A saved recording `id` with audio and a note that says `recording`
    /// with `text`, asked to be transcribed again with the settings the
    /// file holds now.
    fn again(world: &World, id: &str, recording: &Recording, text: &str) {
        std::fs::write(world.recordings().join(format!("{id}.webm")), "audio").unwrap();
        recordings::write(world.recordings(), id, recording, text).unwrap();
        world.worker.again(id, world.hands.settings()).unwrap();
        assert_eq!(world.sent(), [id]);
    }

    /// What `settings.json` holds from now on.
    fn set(world: &World, settings: Result<Settings, String>) {
        *world.hands.settings.lock().unwrap() = Some(settings);
    }

    #[test]
    fn transcribing_again_keeps_both_files_in_place_and_never_pastes() {
        let world = world();
        set(&world, Ok(pasting()));
        let old = copied(
            Some("helo"),
            Some(Problem::NotPasted),
            Some("No Accessibility."),
        );
        again(&world, "a", &old, "the old text");
        assert_eq!(world.files(), ["recordings/a.webm"]);
        assert_eq!(world.note("a"), Some((old, "the old text".into())));

        // A second press finds the worker has it: it changes nothing.
        assert_eq!(world.worker.again("a", Ok(pasting())), Ok(()));
        assert_eq!(world.sent(), ["a"], "sent once");
        assert_eq!(world.files(), ["recordings/a.webm"]);

        world.run();
        // Copied, never pasted, though paste is on.
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
        assert_eq!(
            world.hands.steps(),
            ["transcribe a", &format!("deliver {SAID}")]
        );
        assert_eq!(world.files(), ["recordings/a.webm"]);
    }

    /// While the worker has a recording, it stays in the list as
    /// transcribing, with the text it had, and is not deleted or
    /// swept away. One with no note stays listed too.
    #[test]
    fn a_recording_transcribed_again_stays_listed_as_transcribing_and_is_left_alone() {
        let world = world();
        again(&world, ANCIENT, &copied(None, None, None), "the old text");
        assert_eq!(
            world.folder.list().unwrap(),
            [Listed {
                at: Some(DAY),
                ..transcribing(ANCIENT, 4200, "the old text")
            }]
        );
        // The old text stays on disk, but Copy latest must wait for the retry.
        assert!(world.folder.latest_text().is_err());
        assert_eq!(world.folder.delete(&[ANCIENT.into()]), [BUSY]);
        assert_eq!(world.folder.delete_older(1, 10 * DAY), Ok(0));
        assert_eq!(world.files(), [format!("recordings/{ANCIENT}.webm")]);

        world.run();
        assert_eq!(world.folder.latest_text(), Ok(SAID.into()));
        assert_eq!(world.folder.count(), Ok(1));
        let listed = world.folder.list().unwrap();
        assert_eq!(
            (listed[0].note.clone(), listed[0].text.as_str()),
            (Some(super::Step::Ended(copied(None, None, None))), SAID)
        );

        // Audio with no note is listed while it is transcribed.
        std::fs::write(world.recordings().join("b.webm"), "audio").unwrap();
        world.worker.again("b", Ok(Settings::default())).unwrap();
        assert_eq!(world.folder.list().unwrap()[1], transcribing("b", 0, ""));
    }

    /// A retry rides with the settings read at the click, as a new
    /// recording does with those read as it started: one that waits its
    /// turn is not sent wherever the settings say by then.
    #[test]
    fn a_retry_keeps_the_settings_of_the_click() {
        let world = world();
        again(&world, "a", &copied(None, None, None), "the old text");
        set(&world, Ok(no_transcriber()));
        world.run();
        assert_eq!(
            world.hands.steps(),
            ["transcribe a", &format!("deliver {SAID}")]
        );
    }

    #[test]
    fn a_failed_retry_is_written_to_its_note_which_keeps_its_text() {
        let world = world();
        let old = copied(
            Some("helo"),
            Some(Problem::NotPasted),
            Some("No Accessibility."),
        );
        world.hands.hear("a", || {
            Err(Unheard {
                problem: Problem::NotTranscribed,
                message: "The server answered 500: overloaded".into(),
            })
        });
        again(&world, "a", &old, "hello");
        let failed = Recording::Failed {
            duration_ms: 4200,
            original: Some("helo".into()),
            problem: Problem::NotTranscribed,
            reason: "The server answered 500: overloaded".into(),
        };
        world.run();
        assert_eq!(world.note("a"), Some((failed, "hello".into())));

        // A panic is a failure too.
        world.hands.hear("a", || panic!("the model crashed"));
        again(&world, "a", &old, "hello");
        world.run();
        let (stopped, text) = world.note("a").unwrap();
        assert!(matches!(
            &stopped,
            Recording::Failed { problem: Problem::NotTranscribed, reason, .. }
                if reason.starts_with("Transcription stopped")
        ));
        assert_eq!(text, "hello");
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn an_original_without_a_body_survives_retries_until_there_is_new_text() {
        let world = world();
        world.hands.hear("a", || said(""));
        again(&world, "a", &copied(Some("only words"), None, None), "");
        world.run();
        assert!(matches!(
            world.note("a"),
            Some((Recording::Kept { original: Some(raw), .. }, text))
                if raw == "only words" && text.is_empty()
        ));

        world.worker.again("a", Err("bad settings".into())).unwrap();
        world.run();
        assert!(matches!(
            world.note("a"),
            Some((Recording::Failed { original: Some(raw), .. }, text))
                if raw == "only words" && text.is_empty()
        ));

        world.hands.hear("a", || said(SAID));
        world.worker.again("a", Ok(Settings::default())).unwrap();
        world.run();
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
    }

    /// Once the new text comes back it replaces the old, whatever comes
    /// after: here the clipboard refuses it, and the note holds it.
    #[test]
    fn a_retry_whose_copy_fails_is_failed_with_the_new_text() {
        let world = world();
        again(
            &world,
            "a",
            &copied(Some("old raw"), None, None),
            "the old text",
        );
        *world.hands.cleaned.lock().unwrap() = Some(Box::new(|| Cleanup::Cleaned {
            text: "New text.".into(),
        }));
        *world.hands.delivers.lock().unwrap() = Some(Err("The clipboard is busy".into()));
        world.run();
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Failed {
                    duration_ms: 4200,
                    original: Some(SAID.into()),
                    problem: Problem::NotCopied,
                    reason: "The clipboard is busy".into()
                },
                "New text.".into()
            ))
        );
    }

    #[test]
    fn a_retry_with_nothing_heard_or_nothing_to_hear_with_says_so_in_its_note_and_keeps_the_text() {
        let world = world();
        let old = Recording::Pasted {
            duration_ms: 4200,
            original: Some("helo".into()),
            problem: None,
            reason: None,
        };
        let kept = |problem| Recording::Kept {
            duration_ms: 4200,
            original: Some("helo".into()),
            problem,
            reason: None,
        };
        // Each try ends in the note, with the text it had.
        let ended = |recording: Recording| {
            assert_eq!(world.note("a"), Some((recording, "hello".into())));
        };

        world.hands.hear("a", || said(""));
        again(&world, "a", &old, "hello");
        world.run();
        ended(kept(Problem::NoSpeech));

        set(&world, Ok(no_transcriber()));
        again(&world, "a", &old, "hello");
        world.run();
        ended(kept(Problem::NoTranscriber));

        set(&world, Err("settings.json could not be read".into()));
        again(&world, "a", &old, "hello");
        world.run();
        ended(Recording::Failed {
            duration_ms: 4200,
            original: Some("helo".into()),
            problem: Problem::NotTranscribed,
            reason: "settings.json could not be read".into(),
        });

        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn launch_imports_legacy_audio_and_never_replays_work() {
        let world = world();
        for name in ["a.recording.webm", "b.webm", "c.webm"] {
            std::fs::write(world.working().join(name), name).unwrap();
        }
        let old = copied(None, None, None);
        recordings::write(world.recordings(), "c", &old, "the old text").unwrap();
        let note = world.note("c").unwrap();
        *world.hands.settings.lock().unwrap() = Some(Ok(pasting()));
        for _ in 0..2 {
            world.folder.recover().unwrap();
            assert!(world.working().read_dir().unwrap().next().is_none());
            world.run();
            assert!(world.hands.steps().is_empty());
            assert_eq!(world.note("c").unwrap(), note);
            assert_eq!(world.folder.list().unwrap().len(), 3);
            assert!(!world.folder.unfinished());
        }
        assert_eq!(
            std::fs::read(world.folder.recording_path("a")).unwrap(),
            b"a.recording.webm"
        );
        assert_eq!(
            std::fs::read(world.folder.recording_path("b")).unwrap(),
            b"b.webm"
        );
        assert_eq!(
            std::fs::read(world.folder.recording_path("c")).unwrap(),
            b"c.webm"
        );
    }

    #[test]
    fn restart_drops_queued_jobs_and_preserves_an_interrupted_retry() {
        let world = world();
        world.hand_over(world.recorded("fresh")).unwrap();
        std::fs::write(world.folder.recording_path("retry"), "audio").unwrap();
        recordings::write(
            world.recordings(),
            "retry",
            &copied(None, None, None),
            "prior",
        )
        .unwrap();
        world.worker.again("retry", Ok(pasting())).unwrap();
        let fresh = Arc::new(Folder::new(world._dir.path(), Box::new(|_| {})));
        fresh.recover().unwrap();
        let (send, queue) = mpsc::unbounded_channel();
        drop(send);
        tauri::async_runtime::block_on(run(fresh.clone(), world.hands.clone(), queue));
        assert!(world.hands.steps().is_empty());
        let rows = fresh.list().unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|r| r.audio));
        assert!(rows[0].note.is_none());
        let db = rusqlite::Connection::open(fresh.data.join(files::LIBRARY)).unwrap();
        let ids: String = db
            .query_row(
                "SELECT group_concat(id, ',' ORDER BY id) FROM history",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(ids, "fresh,retry");
        assert_eq!(rows[1].text, "prior");
        assert!(!fresh.unfinished());
    }

    /// Audio left recording by a session that ended may be one the person
    /// cancelled, whose delete failed: it is kept and listed, and goes
    /// nowhere until Transcribe is pressed.
    #[test]
    fn what_a_session_left_recording_is_listed_untranscribed_until_asked() {
        let world = world();
        std::fs::write(world.folder.recording_path("a"), "audio").unwrap();
        world.folder.recover().unwrap();
        assert!(world.sent().is_empty());
        world.run();
        assert_eq!(world.hands.steps(), Vec::<String>::new());
        assert_eq!(
            world.folder.list().unwrap(),
            [Listed {
                id: "a".into(),
                at: None,
                note: None,
                text: String::new(),
                audio: true,
            }]
        );
        world.worker.again("a", Ok(Settings::default())).unwrap();
        world.run();
        assert_eq!(world.note("a"), Some((unsaid(), SAID.into())));
    }

    #[test]
    fn clipboard_and_history_can_each_fail_independently() {
        for copied in [true, false] {
            for saved in [true, false] {
                let world = world();
                let blocked = world.folder.data.join(files::LIBRARY);
                if !saved {
                    std::fs::create_dir(&blocked).unwrap();
                }
                if !copied {
                    *world.hands.delivers.lock().unwrap() = Some(Err("busy".into()));
                }
                world.finish(world.recorded("a"));
                assert_eq!(world.folder.has_unsaved(), !saved);
                let steps = world.hands.steps();
                if !saved {
                    {
                        let pending = world.folder.pending.lock().unwrap();
                        let result = &pending["a"].result;
                        assert_eq!(result.text, SAID);
                        assert_eq!(matches!(result.note, Recording::Copied { .. }), copied);
                    }
                    assert!(world.folder.resolve("a", false).is_err());
                    assert_eq!(world.folder.delete(&["a".into()]), [BUSY]);
                    world.worker.again("a", Ok(Settings::default())).unwrap();
                    assert!(world.sent().is_empty());
                    std::fs::remove_dir(&blocked).unwrap();
                    recordings::write(world.recordings(), "a", &unsaid(), "edited elsewhere")
                        .unwrap();
                    assert!(world.folder.resolve("a", false).is_err());
                    assert_eq!(world.note("a").unwrap().1, "edited elsewhere");
                    assert!(world.folder.list().unwrap().is_empty());
                    rusqlite::Connection::open(&blocked)
                        .unwrap()
                        .execute("DELETE FROM recordings WHERE id = 'a'", [])
                        .unwrap();
                    world.folder.resolve("a", false).unwrap();
                }
                assert_eq!(world.hands.steps(), steps);
                assert!(!world.folder.has_unsaved());
                let (note, text) = world.note("a").unwrap();
                assert_eq!(text, SAID);
                assert_eq!(matches!(note, Recording::Copied { .. }), copied);
            }
        }
    }

    #[test]
    fn latest_skips_a_live_capture_but_never_skips_audio_without_text() {
        let world = world();
        recordings::write(world.recordings(), "a", &unsaid(), "older").unwrap();
        world.recorded("b");
        assert_eq!(world.folder.latest_text(), Ok("older".into()));
        world.folder.release_capture("b");
        assert_eq!(world.folder.count(), Ok(2));
        assert_eq!(
            world.folder.latest_text(),
            Err("The latest recording has no text.".into())
        );
    }

    #[test]
    fn pending_note_is_excluded_before_disk_reads() {
        let world = world();
        let blocked = world.folder.data.join(files::LIBRARY);
        std::fs::create_dir(&blocked).unwrap();
        world.recorded("a");
        world
            .folder
            .file_away("a", copied(None, None, None), Some(SAID));
        std::fs::remove_dir(blocked).unwrap();
        recordings::write(world.recordings(), "b", &unsaid(), "healthy").unwrap();
        let db = rusqlite::Connection::open(world.folder.data.join(files::LIBRARY)).unwrap();
        db.execute(
            "INSERT INTO recordings (id, status) VALUES ('a', 'unknown')",
            [],
        )
        .unwrap();
        let snapshot = world.folder.history();
        assert!(snapshot.error.is_none());
        assert_eq!(snapshot.rows.len(), 1);
        assert_eq!(snapshot.rows[0].id, "b");
        assert_eq!(world.folder.latest_text(), Ok("healthy".into()));
        assert_eq!(world.folder.count(), Ok(1));
        assert_eq!(snapshot.unsaved[0].text, SAID);
    }

    #[test]
    fn intentional_fallback_is_success_unless_an_earlier_step_failed() {
        let result = |how, error| delivered(1, None, SAID, SAID, error, Ok(how));
        assert!(matches!(
            result(Delivered::Manual("Paste.".into()), None),
            Recording::Copied {
                problem: None,
                reason: Some(_),
                ..
            }
        ));
        assert!(matches!(
            result(Delivered::Preserved, None),
            Recording::Transcribed {
                problem: None,
                reason: Some(_),
                ..
            }
        ));
        assert!(matches!(
            result(Delivered::Preserved, Some("offline".into())),
            Recording::Transcribed {
                problem: Some(Problem::NotCleaned),
                ..
            }
        ));
    }

    #[test]
    fn failed_listing_and_discard_leave_other_transcripts_intact() {
        let world = world();
        std::fs::remove_dir(world.recordings()).unwrap();
        std::fs::write(world.recordings(), "blocked").unwrap();
        for id in ["a", "b"] {
            world
                .folder
                .file_away(id, copied(None, None, None), Some(&format!("  {id}\n")));
        }
        assert!(world.folder.unfinished());
        let snapshot = world.folder.history();
        assert!(snapshot.error.is_some());
        assert!(snapshot.rows.is_empty());
        assert_eq!(snapshot.unsaved[0].text, "  b\n");
        assert_eq!(world.folder.pending.lock().unwrap().len(), 2);
        world.folder.resolve("a", true).unwrap();
        assert!(world.folder.has_unsaved());
        assert_eq!(
            world.folder.pending.lock().unwrap()["b"].result.text,
            "  b\n"
        );
        world.folder.resolve("b", true).unwrap();
        assert!(!world.folder.has_unsaved());
    }

    #[test]
    fn retry_replaces_only_the_known_old_note() {
        let world = world();
        recordings::write(world.recordings(), "a", &unsaid(), "old").unwrap();
        let db = rusqlite::Connection::open(world.folder.data.join(files::LIBRARY)).unwrap();
        db.execute_batch(
            "CREATE TRIGGER blocked BEFORE UPDATE ON recordings
            BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
        )
        .unwrap();
        world
            .folder
            .file_away("a", copied(None, None, None), Some(SAID));
        assert!(world.folder.has_unsaved());
        assert_eq!(world.note("a").unwrap().1, "old");

        db.execute_batch(
            "DROP TRIGGER blocked;
            UPDATE recordings SET reason = 'edited elsewhere' WHERE id = 'a';",
        )
        .unwrap();
        assert!(world.folder.resolve("a", false).is_err());
        assert_eq!(world.note("a").unwrap().1, "old");
        db.execute("UPDATE recordings SET reason = NULL WHERE id = 'a'", [])
            .unwrap();
        world.folder.resolve("a", false).unwrap();
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
    }

    #[test]
    fn import_and_capture_never_replace_existing_audio() {
        let world = world();
        let saved = world.folder.recording_path("a");
        let legacy = world.working().join("a.webm");
        std::fs::write(&saved, "original").unwrap();
        std::fs::write(&legacy, "other").unwrap();
        world.folder.recover().unwrap();
        assert!(world.folder.begin_capture("a").is_err());
        assert!(world.folder.discard("a").is_err());
        world.run();
        assert!(world.hands.steps().is_empty());
        assert_eq!(std::fs::read(saved).unwrap(), b"original");
        assert_eq!(std::fs::read(legacy).unwrap(), b"other");
    }

    #[test]
    fn a_retry_of_a_recording_with_no_audio_is_refused_and_moves_nothing() {
        let world = world();
        let worker = &world.worker;
        let old = (copied(None, None, None), "hello".to_string());
        recordings::write(world.recordings(), "b", &old.0, &old.1).unwrap();
        assert_eq!(
            worker.again("b", Ok(Settings::default())),
            Err("This recording has no audio to transcribe.".into())
        );
        assert_eq!(world.note("b"), Some(old));
        assert!(world.sent().is_empty());
        assert!(worker.again("../a", Ok(Settings::default())).is_err());
        assert!(world.files().is_empty());
        assert!(world.folder.begin_capture("b").is_err());
    }

    #[test]
    fn a_partial_delete_continues_and_announces_one_change_not_a_step() {
        let world = world();
        world.finish(world.recorded("a"));
        world.finish(world.recorded("b"));
        world.recorded("live");
        world.hands.log.lock().unwrap().clear();
        let ids = ["a", "missing", "live", "b"].map(String::from);
        assert_eq!(world.folder.delete(&ids), [GONE, BUSY]);
        assert_eq!(world.hands.log(), ["changed"]);
        assert_eq!(world.files(), ["recordings/live.webm"]);
        assert!(world.note("a").is_none() && world.note("b").is_none());
    }

    #[test]
    fn recovery_and_retention_leave_legacy_saved_text_alone() {
        let world = world();
        let kept = world._dir.path().join("Kept");
        let passage = kept.join(format!("data/dictations/{ANCIENT}.md"));
        let receipts = kept.join(".epicenter/dictations.sqlite");
        for file in [&passage, &receipts] {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        }
        std::fs::write(&passage, "Edited outside Whispering").unwrap();
        std::fs::write(&receipts, b"opaque receipt data").unwrap();
        // A migrated note in the app's own folder follows retention.
        let legacy = world.recordings().join(format!("{ANCIENT}.md"));
        std::fs::write(&legacy, "old").unwrap();
        *world.hands.settings.lock().unwrap() = Some(Ok(keeping_a_week()));

        world.folder.recover().unwrap();
        world.run();

        assert!(world.files().is_empty());
        assert!(!legacy.exists());
        world.folder.recover().unwrap();
        assert!(world.note(ANCIENT).is_none());
        assert_eq!(
            std::fs::read(&passage).unwrap(),
            b"Edited outside Whispering"
        );
        assert_eq!(std::fs::read(&receipts).unwrap(), b"opaque receipt data");
    }

    #[test]
    fn retention_deletes_only_finished_recordings_older_than_it_keeps() {
        let world = world();
        let queued = format!("{ANCIENT}-queued");
        let done = format!("{ANCIENT}-done");
        world.hand_over(world.recorded(&queued)).unwrap();
        recordings::write(world.recordings(), &done, &copied(None, None, None), "old").unwrap();
        recordings::write(
            world.recordings(),
            "sample",
            &copied(None, None, None),
            "no time",
        )
        .unwrap();

        let now = 10 * DAY;
        world.hands.log.lock().unwrap().clear();
        // The count asked first is of what goes.
        assert_eq!(world.folder.count_older(7, now), Ok(1));
        assert_eq!(world.folder.delete_older(7, now), Ok(1));
        assert!(world.note(&done).is_none());
        assert_eq!(world.folder.count_older(7, now), Ok(0));
        assert_eq!(world.folder.delete_older(7, now), Ok(0));
        // One event for the sweep, and none for a sweep that deleted nothing.
        assert_eq!(world.hands.log(), ["changed"]);
        assert_eq!(world.files(), [format!("recordings/{queued}.webm")]);
        assert_eq!(world.note("sample").unwrap().1, "no time");
        assert!(world.folder.count_older(0, now).is_err());
        assert!(world.folder.delete_older(0, now).is_err());
    }

    /// Retention runs at launch and when fewer days are chosen: an old
    /// recording outlives the recordings made after it until then.
    #[test]
    fn finishing_a_recording_deletes_no_old_one() {
        let world = world();
        *world.hands.settings.lock().unwrap() = Some(Ok(keeping_a_week()));
        // Old by the time the worker has swept at launch and taken "a".
        let recordings = world.recordings().to_path_buf();
        world.hands.hear("a", move || {
            recordings::write(&recordings, ANCIENT, &copied(None, None, None), "old").unwrap();
            said(SAID)
        });
        let mut job = world.recorded("a");
        job.settings = Ok(keeping_a_week());
        world.finish(job);
        assert!(world.note(ANCIENT).is_some() && world.note("a").is_some());
    }

    #[test]
    #[ignore = "requires the local Cloud integration fixture"]
    fn local_worker_dictate() {
        assert!(crate::epicenter::cloud_origin().starts_with("http://localhost:"));
        let root = std::path::PathBuf::from(std::env::var_os("WHISPERING_FIXTURE").unwrap());
        let mut world = world();
        Arc::get_mut(&mut world.hands).unwrap().cloud_fixture = Some(root);
        *world.hands.delivers.lock().unwrap() = Some(Ok(Delivered::Pasted));
        std::fs::write(
            world.folder.data.join("dictionary.txt"),
            "alpha -> beta\nbeta -> gamma",
        )
        .unwrap();
        world.hands.hear("a", || said("alpha send this tomorrow"));
        let mut job = world.recorded("a");
        job.settings = Ok(Settings {
            output_paste: true,
            cleanup_provider: crate::settings::CleanupProvider::Epicenter,
            ..Settings::default()
        });
        world.finish(job);
        let expected = std::env::var("WHISPERING_EXPECTED").unwrap();
        let deliveries: Vec<_> = world
            .hands
            .log()
            .into_iter()
            .filter(|line| line.starts_with("deliver "))
            .collect();
        assert_eq!(deliveries, [format!("deliver {expected}, may paste")]);
        assert_eq!(world.note("a").unwrap().1, expected);
    }

    #[test]
    fn one_dictionary_pass_after_cleanup_or_fallback() {
        let cases: [(fn() -> Cleanup, &str); 3] = [
            (|| Cleanup::Skipped, "beta original"),
            (
                || Cleanup::NotCleaned {
                    reason: "offline".into(),
                },
                "beta original",
            ),
            (
                || Cleanup::Cleaned {
                    text: "alpha cleaned".into(),
                },
                "beta cleaned",
            ),
        ];
        for (cleanup, expected) in cases {
            let world = world();
            let path = world.folder.data.join("dictionary.txt");
            std::fs::write(&path, "alpha -> beta\nbeta -> gamma").unwrap();
            world.hands.hear("a", move || {
                std::fs::write(&path, "alpha -> changed").unwrap();
                said("alpha original")
            });
            *world.hands.cleaned.lock().unwrap() = Some(Box::new(cleanup));
            world.finish(world.recorded("a"));
            let (note, text) = world.note("a").unwrap();
            assert_eq!(text, expected);
            assert!(
                matches!(note, Recording::Copied { original: Some(raw), .. } if raw == "alpha original")
            );
        }
    }

    #[test]
    fn reveal_selects_the_audio_or_the_library_for_a_text_only_recording() {
        let world = world();
        let reveal = |id| world.folder.reveal_path(id);
        let audio = world.recordings().join("a.webm");
        let library = world.folder.data.join(files::LIBRARY);
        assert!(reveal("../settings").is_err());
        assert!(reveal("a").is_err());
        std::fs::write(&audio, "audio").unwrap();
        assert_eq!(reveal("a").unwrap(), audio);
        recordings::write(world.recordings(), "a", &unsaid(), "words").unwrap();
        assert!(reveal("missing").is_err());
        assert_eq!(reveal("a").unwrap(), audio);
        world.worker.again("a", Ok(pasting())).unwrap();
        assert_eq!(reveal("a").unwrap_err(), BUSY);
        world.run();
        std::fs::remove_file(&audio).unwrap();
        assert_eq!(reveal("a").unwrap(), library);
    }

    #[test]
    fn recording_reads_reject_paths_and_report_missing_audio() {
        let world = world();
        assert!(read_recording(&world.folder, "../settings")
            .unwrap_err()
            .contains("not a recording"));
        assert_eq!(
            read_recording(&world.folder, "a").unwrap_err(),
            "This recording's audio is gone."
        );
    }
}
