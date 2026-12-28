//! The worker: finishes recordings one at a time, oldest first. The folder
//! is the state and a rename is each hand-over: the worker has a recording
//! exactly while its audio is in `working/`. Only what rides with a
//! recording (its settings and any command reply) goes over a channel:
//!
//! ```txt
//! working/<id>.recording.webm   the microphone is writing it
//! working/<id>.webm             handed over: the worker's to finish
//! recordings/<id>.webm          finished; changed only by the person
//! recordings/<id>.md            the note, which never leaves recordings/
//! ```
//!
//! A recording the microphone has stopped is renamed from its recording
//! name to `<id>.webm` (`Worker::hand_over`, from `microphone.rs`), and the
//! worker is nudged. It takes the oldest `<id>.webm` in `working/` (an id
//! starts with its time), transcribes it with dictionary hints, cleans it up,
//! applies replacements and delivers it through the clipboard or back to
//! a waiting command. The worker writes the note `<id>.md` with
//! the outcome in `recordings/` and moves the audio in beside it. What it
//! is doing meanwhile (transcribing, cleaning up) is said to the windows
//! and never written. Transcribing again moves the audio back to
//! `working/` (`Worker::again`). Where the audio is says everything: the
//! worker has a recording exactly while its audio is in `working/`, and
//! the list shows it as transcribing then.
//!
//! The settings are read once, when a recording starts, and ride with it:
//! its job is sent to the worker on its channel before the rename, and the
//! worker keeps the jobs it has been sent, by id, until it takes the
//! recording; transcribing again sends one too, read at the click, with
//! paste off. One it finds with none (left by a session that quit) is read
//! with current settings. Recovery never pastes or copies a command transcript.
//!
//! Retention reads the settings afresh, once, at launch; choosing fewer
//! days deletes what is older then (`recordings_delete_older`).
//!
//! Every change to the folders emits `recordings-changed`. A step of a
//! recording carries its id and what it is doing or how it ended, so the
//! pill follows a recording without reading the folder; any other change
//! carries nothing, and the main window lists the folder again.

use std::collections::{BTreeMap, HashMap, HashSet};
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
/// step of a recording, or null for any other change (a delete, a sweep,
/// a retry's audio moving back).
pub const RECORDINGS_CHANGED: &str = "recordings-changed";

/// A step of a new recording or of a retry, which the pill shows.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct RecordingChanged {
    pub id: String,
    /// What the recording is doing, or how it ended.
    pub note: Step,
}

/// What a recording is doing while the worker has it. It is said to the
/// windows and never written: a note says only how a recording ended.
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

/// A step of a recording as the pill shows it: under way, or how it ended,
/// in the shape a note's front matter has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(untagged)]
pub enum Step {
    Working(Progress),
    Ended(Recording),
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

/// Why a transcription gave no text: the problem a note names, and the
/// cause's own message.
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

/// One command owns this reply, even if other recordings finish first.
pub type Transcript = tokio::sync::oneshot::Sender<Result<String, String>>;

/// Only the command's destination survives a restart. Its reply channel is gone.
pub const COMMAND_SUFFIX: &str = "-cli";

#[derive(Debug)]
enum Output {
    Clipboard,
    Command(Option<Transcript>),
}

/// A recording for the worker to finish: what rides with it, sent to the
/// worker before its hand-over, until the worker takes it.
#[derive(Debug)]
pub struct Job {
    output: Output,
    pub id: String,
    pub duration_ms: u32,
    /// Why the microphone ended it, when no one asked it to stop.
    pub ended: Option<Ended>,
    /// The settings when it started recording (or, transcribed again, when
    /// that was asked; left by a session that ended, when the worker took
    /// it), or why they could not be read.
    pub settings: Result<Settings, String>,
}

/// What the worker takes from its channel.
pub enum Work {
    /// The job of a recording about to be handed over or taken back. It is
    /// sent before the rename, so the worker has it once it can find the
    /// file.
    Ride(Job),
    /// The handover failed after sending the job. Release its caller.
    Forget(String),
    /// Look in `working/`: a recording was handed over or taken back.
    Nudge,
}

/// Tells the windows the folders changed, with the step when it is one.
type Tell = Box<dyn Fn(Option<RecordingChanged>) + Send + Sync>;

/// `recordings/` and `working/`. Every change tells the windows.
pub struct Folder {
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

impl Folder {
    /// The folders in `data`, the app's data directory.
    pub fn new(data: &Path, tell: Tell) -> Self {
        Self {
            data: data.to_path_buf(),
            recordings: data.join(files::RECORDINGS),
            working: data.join(files::WORKING),
            tell,
        }
    }

    /// Say the folders changed, with no step to show.
    fn changed(&self) {
        (self.tell)(None);
    }

    /// Say what the recording `id` is doing now, or how it ended.
    fn said(&self, id: &str, note: Step) {
        (self.tell)(Some(RecordingChanged {
            id: id.to_string(),
            note,
        }));
    }

    /// Say what the recording `id` is doing now.
    fn step(&self, id: &str, progress: Progress) {
        self.said(id, Step::Working(progress));
    }

    /// Where the audio of `id` is in `dir`.
    fn audio(dir: &Path, id: &str) -> PathBuf {
        dir.join(format!("{id}.webm"))
    }

    /// Only reveal settled files. A retry can move audio into working/
    /// or the user can remove a file after History last saw the pair.
    fn reveal_path(&self, id: &str, has_transcript: bool) -> Result<PathBuf, String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording"));
        }
        if self.busy(id) {
            return Err(BUSY.to_string());
        }
        let note = self.recordings.join(format!("{id}.md"));
        let audio = Self::audio(&self.recordings, id);
        let paths = if has_transcript {
            [note, audio]
        } else {
            [audio, note]
        };
        for path in paths {
            match path.symlink_metadata() {
                Ok(meta) if meta.is_file() => return Ok(path),
                Ok(_) => continue,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(format!("Could not locate the recording: {error}")),
            }
        }
        Err("The recording’s files could not be found.".into())
    }

    /// Whether the worker has the recording `id`: its audio is in
    /// `working/`, handed over or taken back.
    fn busy(&self, id: &str) -> bool {
        recordings::is_id(id) && Self::audio(&self.working, id).exists()
    }

    /// Where the microphone writes the recording `id` while it records
    /// (the recorder plugin names it so).
    pub fn recording_path(&self, id: &str) -> PathBuf {
        self.working.join(format!("{id}.recording.webm"))
    }

    /// Throw away the recording the microphone just stopped, or could not
    /// start: whatever audio it left is deleted.
    pub fn discard(&self, id: &str) -> Result<(), String> {
        match std::fs::remove_file(self.recording_path(id)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                Err(format!("Recording {id} could not be deleted: {error}"))
            }
            _ => Ok(()),
        }
    }

    /// The length of the saved recording `id`, from its note; 0 without one.
    fn length(&self, id: &str) -> u32 {
        recordings::read(&self.recordings, &[id.to_string()])
            .ok()
            .and_then(|mut notes| notes.pop())
            .map_or(0, |note| note.recording.duration_ms())
    }

    /// The oldest recording handed over in `working/`, but those in `skip`.
    /// A recording name (`<id>.recording.webm`) is no id, so the one the
    /// microphone is writing is never taken.
    fn next(&self, skip: &HashSet<String>) -> Result<Option<String>, String> {
        Ok(recordings::ids(&self.working)?
            .into_iter()
            .find(|(id, (_, audio))| *audio && !skip.contains(id))
            .map(|(id, _)| id))
    }

    /// Write how the recording `id` ended to its note in `recordings/`,
    /// with `text` or the body the note has, then move its audio in beside
    /// it, and say so. A note that cannot be written is logged and the
    /// audio still moves: audio with no note is listed, and Transcribe
    /// gives it one. How it ended is said even when the audio cannot move,
    /// so the pill shows the outcome while the list says transcribing. An
    /// error is why the audio could not move.
    fn file_away(
        &self,
        id: &str,
        mut recording: Recording,
        text: Option<&str>,
    ) -> Result<(), String> {
        if let Err(message) = recordings::update(&self.recordings, id, &mut recording, text) {
            log::warn!("{message}");
        }
        let moved = std::fs::create_dir_all(&self.recordings)
            .and_then(|()| {
                std::fs::rename(
                    Self::audio(&self.working, id),
                    Self::audio(&self.recordings, id),
                )
            })
            .map_err(|error| {
                format!("The audio of {id} could not be moved into the list: {error}")
            });
        self.said(id, Step::Ended(recording));
        moved
    }

    /// Keep what a session that ended left recording, and hand none of it
    /// over: nothing can be recording at launch, so each
    /// `working/<id>.recording.webm` (a quit or a crash while recording, or
    /// a cancel whose delete failed) moves to `recordings/<id>.webm`. It is
    /// listed as audio with no note, which Transcribe or Delete settles:
    /// audio the person may have thrown away is never sent anywhere
    /// unasked. Run before the microphone can record, so it never moves
    /// one under way. Answers the ids moved; one that cannot move is
    /// logged and left.
    pub fn recover(&self) -> Result<Vec<String>, String> {
        let entries = match std::fs::read_dir(&self.working) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => {
                return Err(format!(
                    "{} could not be read: {error}",
                    self.working.display()
                ))
            }
        };
        std::fs::create_dir_all(&self.recordings)
            .map_err(|error| format!("{} could not be made: {error}", self.recordings.display()))?;
        let mut kept = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(id) = name
                .to_str()
                .and_then(|name| name.strip_suffix(".recording.webm"))
            else {
                continue;
            };
            if !recordings::is_id(id) {
                continue;
            }
            match std::fs::rename(entry.path(), Self::audio(&self.recordings, id)) {
                Ok(()) => kept.push(id.to_string()),
                Err(error) => {
                    log::warn!("Recording {id} could not be moved into the list: {error}")
                }
            }
        }
        Ok(kept)
    }

    /// Delete the recording `id`, note and audio. Refused while the worker
    /// has it, which would file it away again, and when it is not there. A
    /// delete that failed says the recording changed too: its audio may be
    /// gone.
    pub fn delete(&self, id: &str) -> Result<(), String> {
        if self.busy(id) {
            return Err(BUSY.to_string());
        }
        let removed = recordings::remove(&self.recordings, id);
        self.changed();
        removed.and_then(|found| found.then_some(()).ok_or_else(|| GONE.to_string()))
    }

    /// The recordings made more than `keep_days` days before `now`
    /// (milliseconds since 1970): what retention deletes. Their age is read
    /// from their names, and none the worker has is among them.
    fn older(&self, keep_days: u32, now: i64) -> Result<Vec<String>, String> {
        if keep_days == 0 {
            return Err("Recordings are kept for at least one day.".to_string());
        }
        Ok(recordings::ids(&self.recordings)?
            .into_keys()
            .filter(|id| recordings::is_older(id, keep_days, now) && !self.busy(id))
            .collect())
    }

    /// How many recordings `delete_older` would delete now.
    pub fn count_older(&self, keep_days: u32, now: i64) -> Result<usize, String> {
        Ok(self.older(keep_days, now)?.len())
    }

    /// Delete every recording made more than `keep_days` days before `now`,
    /// note and audio. Answers the ids deleted. One event says so, however
    /// many went, and when a delete failed part way.
    pub fn delete_older(&self, keep_days: u32, now: i64) -> Result<Vec<String>, String> {
        let old = self.older(keep_days, now)?;
        let removed = old
            .iter()
            .try_for_each(|id| recordings::remove(&self.recordings, id).map(drop));
        if !old.is_empty() {
            self.changed();
        }
        removed.map(|()| old)
    }

    fn latest_text(&self) -> Result<String, String> {
        let latest = self
            .list()?
            .pop()
            .ok_or_else(|| "There is no recording yet.".to_string())?;
        // A retry retains the old note while its audio is in working/.
        if matches!(latest.note, Some(Step::Working(_))) {
            return Err("The latest recording is still being transcribed.".into());
        }
        if latest.text.is_empty() {
            return Err("The latest recording has no text.".into());
        }
        Ok(latest.text)
    }

    /// Every recording, oldest first: each in `recordings/` with its
    /// current status, and each the worker has (its audio in `working/`)
    /// as transcribing, with the text its note had, if it has one.
    pub fn list(&self) -> Result<Vec<Listed>, String> {
        let mut listed: BTreeMap<String, Listed> = recordings::list(&self.recordings)?
            .into_iter()
            .map(|listed| (listed.id.clone(), listed))
            .collect();
        for (id, (_, audio)) in recordings::ids(&self.working)? {
            if !audio {
                continue;
            }
            let row = listed.entry(id.clone()).or_insert_with(|| Listed {
                at: recordings::recorded_at(&id),
                id,
                note: None,
                text: String::new(),
                audio: false,
            });
            let duration_ms = match &row.note {
                Some(Step::Ended(note)) => note.duration_ms(),
                _ => 0,
            };
            row.note = Some(Step::Working(Progress::Transcribing { duration_ms }));
        }
        Ok(listed.into_values().collect())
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
/// recordings older than the settings keep are deleted, and everything
/// handed over in `working/` is finished, oldest first.
pub async fn run<H: Hands>(
    folder: Arc<Folder>,
    hands: Arc<H>,
    mut work: mpsc::UnboundedReceiver<Work>,
) {
    sweep(&folder, &hands).await;
    // The job of each recording sent this session, by id, until it is taken.
    let mut riding = HashMap::new();
    // A recording whose audio could not be moved into `recordings/` is not
    // taken again this session, so it is never transcribed over and over.
    // It stays listed as transcribing, deletes of it are
    // refused, and Transcribe does nothing, until the next launch finishes
    // it.
    let mut stuck = HashSet::new();
    loop {
        let scan_error = match folder.next(&stuck) {
            Ok(Some(id)) => {
                // A job is sent before its rename: with the file found, it
                // is in the channel by now, if it has one.
                while let Ok(sent) = work.try_recv() {
                    take(&mut riding, sent);
                }
                let job = riding
                    .remove(&id)
                    .unwrap_or_else(|| leftover(&folder, &*hands, &id));
                if let Err(message) = settle(&folder, &hands, job).await {
                    log::warn!("{message}");
                    stuck.insert(id);
                }
                continue;
            }
            Ok(None) => None,
            Err(message) => {
                log::warn!("{message}");
                Some(message)
            }
        };
        // The next message might never come. Release a waiting script if
        // listing failed or its audio vanished. During a normal handover
        // the original name exists until the new one does, in that order.
        for job in riding.values_mut() {
            let Output::Command(reply @ Some(_)) = &mut job.output else {
                continue;
            };
            if scan_error.is_none()
                && (folder.recording_path(&job.id).exists()
                    || Folder::audio(&folder.working, &job.id).exists())
            {
                continue;
            }
            if let Some(reply) = reply.take() {
                let _ = reply.send(Err(scan_error.clone().unwrap_or_else(|| {
                    format!(
                        "The audio for {} is no longer in the working folder.",
                        job.id
                    )
                })));
            }
        }
        match work.recv().await {
            None => break,
            Some(sent) => take(&mut riding, sent),
        }
    }
}

/// Keep a job until its recording appears in working/.
fn take(riding: &mut HashMap<String, Job>, work: Work) {
    match work {
        Work::Ride(job) => {
            riding.insert(job.id.clone(), job);
        }
        Work::Forget(id) => {
            riding.remove(&id);
        }
        Work::Nudge => {}
    }
}

/// Delete the recordings older than the settings keep now, when they keep a
/// limit: once, at launch. A recording that grows old meanwhile waits for
/// the next launch.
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

/// The job of a recording found in `working/` with none riding with it,
/// left by a session that ended. Use current settings and never paste.
/// Only ordinary recordings may copy to the clipboard. Its length is
/// its note's, when it has one.
fn leftover<H: Hands>(folder: &Folder, hands: &H, id: &str) -> Job {
    let duration_ms = folder.length(id);
    folder.step(id, Progress::Transcribing { duration_ms });
    Job {
        output: if id.ends_with(COMMAND_SUFFIX) {
            Output::Command(None)
        } else {
            Output::Clipboard
        },
        id: id.to_string(),
        duration_ms,
        ended: None,
        settings: hands.settings().map(|settings| Settings {
            output_paste: false,
            ..settings
        }),
    }
}

/// Finish the recording `id` in `working/` and file it away in
/// `recordings/`. A step that panics still ends the recording, as failed.
/// An error is why its audio could not be moved.
async fn settle<H: Hands>(
    folder: &Arc<Folder>,
    hands: &Arc<H>,
    mut job: Job,
) -> Result<(), String> {
    let transcript = match &mut job.output {
        Output::Clipboard => None,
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
    let filed = folder.file_away(&id, recording, text.as_deref());
    if let Some((reply, error)) = response {
        let result = match error {
            Some(message) => Err(message),
            None => text
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "No speech detected.".to_string()),
        };
        let _ = reply.send(result);
    }
    filed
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

/// Only the worker reads audio for inference. A retry and crash recovery
/// both put the recording back in the same working folder.
fn read_recording(folder: &Folder, id: &str) -> Result<(Vec<u8>, Dictionary), String> {
    if !recordings::is_id(id) {
        return Err(format!("{id:?} is not a recording"));
    }
    let audio = std::fs::read(Folder::audio(&folder.working, id)).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "This recording's audio is gone.".to_string()
        } else {
            format!("This recording's audio could not be read: {error}")
        }
    })?;
    Ok((audio, Dictionary::read(&folder.data)))
}

/// Transcribe the recording, clean up its text and deliver it: how it
/// ended, and its new text, or None to keep the text its note has (a retry
/// that made none keeps its old text).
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
    if matches!(output, Output::Command(_)) {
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
    }
    let delivery = hands.deliver(&text, may_paste).await;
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
    let (problem, reason) = match (ended, not_cleaned, went) {
        (Some(ended), _, _) => (Some(ended.into()), None),
        (None, Some(reason), _) => (Some(Problem::NotCleaned), Some(reason)),
        (None, None, Delivered::NotPasted(reason)) => (Some(Problem::NotPasted), Some(reason)),
        (None, None, _) => (None, None),
    };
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

/// The worker as the app holds it: the folder and the channel that nudges it.
#[derive(Clone)]
pub struct Worker {
    pub folder: Arc<Folder>,
    pub work: mpsc::UnboundedSender<Work>,
}

impl Worker {
    fn send(&self, work: Work) {
        if self.work.send(work).is_err() {
            log::warn!("Whispering's worker has stopped; what it has waits for the next launch.");
        }
    }

    /// Hand over the recording the microphone just stopped: its audio is
    /// `working/<id>.webm` when this answers, and the worker transcribes,
    /// cleans up and delivers it in turn. `ended` is why the microphone
    /// ended it, when it did, and `settings` are the ones read as it
    /// started. An error is why it could not be handed over; the audio is
    /// kept, and listed from the next launch, to transcribe.
    pub fn hand_over(
        &self,
        id: &str,
        duration_ms: u32,
        ended: Option<Ended>,
        settings: Result<Settings, String>,
        transcript: Option<Transcript>,
    ) -> Result<(), String> {
        self.send(Work::Ride(Job {
            output: transcript.map_or(Output::Clipboard, |reply| Output::Command(Some(reply))),
            id: id.to_string(),
            duration_ms,
            ended,
            settings,
        }));
        let folder = &self.folder;
        std::fs::rename(folder.recording_path(id), Folder::audio(&folder.working, id))
            .map_err(|error| {
                self.send(Work::Forget(id.to_string()));
                format!("The recording could not be handed over to be transcribed ({error}). Its audio is kept, and is in the list when Whispering next opens, to transcribe.")
            })?;
        // Said before the nudge and before the microphone says idle. The
        // worker can find the file on the job alone, but says nothing of it
        // until its note is written, so this comes first in practice.
        folder.step(id, Progress::Transcribing { duration_ms });
        self.send(Work::Nudge);
        Ok(())
    }

    /// Transcribe the saved recording `id` again: its audio moves back to
    /// `working/` and takes its turn as a new recording does, with the
    /// settings read now riding with it, as a new recording's do. Only the
    /// audio moves: the note stays in `recordings/`, with its text and
    /// status until the outcome replaces them, and the list shows it as
    /// transcribing meanwhile (`Folder::list`). Its text
    /// is copied and never pasted, since the person may be in another app
    /// by now. A try that cannot transcribe keeps the text it had; once the
    /// new text comes back it replaces the old, whatever comes after. A
    /// refusal (it has no audio) is answered to whoever asked. One the
    /// worker has already changes nothing: a second press sends no job.
    pub fn again(&self, id: &str, settings: Result<Settings, String>) -> Result<(), String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording's id"));
        }
        if self.folder.busy(id) {
            return Ok(());
        }
        if !Folder::audio(&self.folder.recordings, id).exists() {
            return Err(NO_AUDIO.to_string());
        }
        let duration_ms = self.folder.length(id);
        // Sent before the move, as a hand-over's job is. It replaces any job
        // left riding for this id (from a try whose move failed), so the
        // worker uses this click's settings.
        self.send(Work::Ride(Job {
            output: Output::Clipboard,
            id: id.to_string(),
            duration_ms,
            ended: None,
            settings: settings.map(|settings| Settings {
                output_paste: false,
                ..settings
            }),
        }));
        let folder = &self.folder;
        let moved = std::fs::create_dir_all(&folder.working).and_then(|()| {
            std::fs::rename(
                Folder::audio(&folder.recordings, id),
                Folder::audio(&folder.working, id),
            )
        });
        match moved {
            Ok(()) => {
                folder.step(id, Progress::Transcribing { duration_ms });
                self.send(Work::Nudge);
                Ok(())
            }
            // A press a moment earlier moved it: the worker has it.
            Err(_) if folder.busy(id) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(NO_AUDIO.to_string()),
            Err(error) => Err(format!(
                "The recording could not be taken back to transcribe: {error}"
            )),
        }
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
                Transcriber::Fonadalabs => {
                    crate::fonadalabs::transcribe(app, audio, language)
                        .await
                        .map_err(Unheard::from)
                }
            }
        }
    }

    fn clean(&self, settings: Settings, text: String) -> impl Future<Output = Cleanup> + Send {
        let app_read = self.app.clone();
        let data_read = self.data.clone();
        let app_fail = self.app.clone();
        let data_fail = self.data.clone();
        let auth_check = self.app.state::<crate::epicenter::EpicenterAuth>().inner().clone();
        let auth_fail = auth_check.clone();
        let is_epicenter = settings.cleanup_provider == crate::settings::CleanupProvider::Epicenter;
        async move {
            // Skip uploading transcripts for the rest of the UTC day once daily limit is hit.
            let generation = auth_check.flow_generation();
            if is_epicenter && cleanup::will_clean(&settings, &text)
                && auth_check.is_intelligence_rate_limited_today() {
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

/// Start the worker for the app. What the last session left recording is
/// moved into `recordings/` first, here, before the microphone exists to
/// record (`Folder::recover`). Then the worker deletes recordings older
/// than the settings keep and finishes what was handed over in `working/`,
/// off the main thread, and takes recordings as they come.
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
        log::warn!("What the last session was recording could not be kept: {message}");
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

/// Transcribe the saved recording `id` again (`Worker::again`). What the
/// try comes to is its note; an error is a refusal, which left it as it
/// was.
#[tauri::command]
#[specta::specta]
pub async fn recording_transcribe<R: Runtime>(
    app: AppHandle<R>,
    worker: State<'_, Worker>,
    id: String,
) -> Result<(), String> {
    let worker = worker.inner().clone();
    let settings = files::data_dir(&app).and_then(|data| Settings::read(&data));
    files::blocking(move || worker.again(&id, settings)).await
}

/// Every recording, oldest first, with its time, current status, text and
/// whether its audio is there; one the worker has is listed as
/// transcribing.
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
    let text = on_folder(&worker, Folder::latest_text).await?;
    app.clipboard()
        .write_text(text)
        .map_err(|error| error.to_string())
}

/// Select the recording's transcript or audio in the system file manager.
#[tauri::command]
#[specta::specta]
pub async fn recording_reveal(
    worker: State<'_, Worker>,
    id: String,
    has_transcript: bool,
) -> Result<(), String> {
    on_folder(&worker, move |folder| {
        let path = folder.reveal_path(&id, has_transcript)?;
        tauri_plugin_opener::reveal_item_in_dir(path).map_err(|error| error.to_string())
    })
    .await
}

/// Delete the recording `id`, note and audio.
#[tauri::command]
#[specta::specta]
pub async fn recording_delete(worker: State<'_, Worker>, id: String) -> Result<(), String> {
    on_folder(&worker, move |folder| folder.delete(&id)).await
}

/// Delete every recording made more than `keep_days` days ago, note and
/// audio, but one the worker has. Answers how many went.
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
                    return cleanup::clean_with(dir.clone(), _settings, _text, move |lookup| {
                        assert_eq!(lookup, cleanup::KeyLookup::EpicenterIntelligence);
                        assert!(crate::epicenter::is_intelligence_active(&dir));
                        Ok(Some(std::fs::read_to_string(dir.join("fake-key")).unwrap()))
                    }, |_| {}).await;
                }
                self.cleaned.lock().unwrap().as_ref()
                    .map_or(Cleanup::Skipped, |clean| clean())
            }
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
        sent: Mutex<mpsc::UnboundedReceiver<Work>>,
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
                    Some(RecordingChanged { id, note }) => {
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

        /// A recording `id` the microphone has just stopped, its audio
        /// still under its recording name: the job it hands over.
        fn recorded(&self, id: &str) -> Job {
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
                    Output::Clipboard => None,
                    Output::Command(reply) => reply,
                },
            )
        }

        /// What was sent to the worker and has not run yet, as `ride <id>`
        /// or `nudge`; it stays sent.
        fn sent(&self) -> Vec<String> {
            let mut sent = self.sent.lock().unwrap();
            let mut held = Vec::new();
            while let Ok(work) = sent.try_recv() {
                held.push(work);
            }
            let said = held
                .iter()
                .map(|work| match work {
                    Work::Ride(job) => format!("ride {}", job.id),
                    Work::Forget(id) => format!("forget {id}"),
                    Work::Nudge => "nudge".to_string(),
                })
                .collect();
            for work in held {
                self.worker.work.send(work).unwrap();
            }
            said
        }

        /// The note of `id` in `recordings/`.
        fn note(&self, id: &str) -> Option<(Recording, String)> {
            recordings::read(self.recordings(), &[id.to_string()])
                .unwrap()
                .pop()
                .map(|note| (note.recording, note.text))
        }

        /// Run the worker over what is in `working/`, what was sent to it
        /// and `work`, until it is all done, as a launch does.
        fn run(&self, work: Vec<Work>) {
            let (send, queue) = mpsc::unbounded_channel();
            let mut sent = self.sent.lock().unwrap();
            while let Ok(next) = sent.try_recv() {
                send.send(next).unwrap();
            }
            for next in work {
                send.send(next).unwrap();
            }
            drop((send, sent));
            tauri::async_runtime::block_on(run(self.folder.clone(), self.hands.clone(), queue));
        }

        /// Hand `job` over and run the worker until it is done.
        fn finish(&self, job: Job) {
            self.hand_over(job).unwrap();
            self.run(vec![]);
        }
    }

    fn job(id: &str, settings: Settings) -> Job {
        Job {
            output: Output::Clipboard,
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
    fn a_stopped_recording_is_handed_over_by_renaming_it_and_no_note_is_written() {
        let world = world();
        let stopped = world.recorded("a");
        assert_eq!(world.files(), ["working/a.recording.webm"]);
        world.hand_over(stopped).unwrap();
        assert_eq!(world.files(), ["working/a.webm"]);
        assert_eq!(world.folder.list().unwrap(), [transcribing("a", 0, "")]);
        assert_eq!(world.hands.log(), ["changed a: \"transcribing\""]);
        // Its job is sent ahead of the rename, and the nudge after it.
        assert_eq!(world.sent(), ["ride a", "nudge"]);

        // Audio the recorder never made cannot be handed over: no nudge,
        // and nothing said to be under way.
        assert!(world.hand_over(job("b", Settings::default())).is_err());
        assert_eq!(world.sent(), ["ride a", "nudge", "ride b", "forget b"]);
        assert_eq!(world.hands.log(), ["changed a: \"transcribing\""]);
    }

    /// The worker keeps the jobs it is sent, with no lock: a job sent
    /// before its rename reaches the worker even when the worker finds the
    /// file before it reads the channel.
    #[test]
    fn a_job_sent_before_the_rename_is_the_one_the_worker_finishes_with() {
        let world = world();
        // Found in `working/` with the job still unread in the channel,
        // and no nudge at all.
        let mut job = world.recorded("a");
        job.settings = Ok(pasting());
        world.worker.work.send(Work::Ride(job)).unwrap();
        std::fs::rename(
            world.folder.recording_path("a"),
            world.working().join("a.webm"),
        )
        .unwrap();
        world.run(vec![]);
        assert_eq!(
            world.hands.steps(),
            ["transcribe a", &format!("deliver {SAID}, may paste")]
        );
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
            std::fs::rename(world.working(), &saved).unwrap();
            if broken_folder {
                std::fs::write(world.working(), "not a directory").unwrap();
            }
            world.run(vec![]);
            // A dropped sender is not an answer. An idle worker would
            // otherwise keep the channel open until another press.
            let error = result.try_recv().unwrap().unwrap_err();
            assert!(error.contains(if broken_folder {
                "could not be listed"
            } else {
                "no longer"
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
        assert!(result
            .try_recv()
            .unwrap()
            .unwrap_err()
            .contains("Cleanup failed"));
        assert_eq!(world.note("test-cli").unwrap().1, SAID);
        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn recovering_a_command_never_copies_to_the_clipboard() {
        let world = world();
        std::fs::write(world.working().join("orphan-cli.webm"), "audio").unwrap();
        world.run(vec![]);
        assert_eq!(world.hands.steps(), ["transcribe orphan-cli"]);
        assert!(matches!(
            world.note("orphan-cli"),
            Some((Recording::Transcribed { .. }, _))
        ));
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
        assert_eq!(world.files(), ["recordings/a.md", "recordings/a.webm"]);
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
        // Handed over newest first: the worker still takes the oldest.
        let (first, second) = (world.recorded("a"), world.recorded("b"));
        world.hand_over(second).unwrap();
        world.hand_over(first).unwrap();
        world.run(vec![]);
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
    fn the_worker_takes_the_oldest_handed_over_and_never_one_still_recording() {
        let world = world();
        let none = HashSet::new();
        assert_eq!(world.folder.next(&none), Ok(None));
        std::fs::write(world.folder.recording_path("a"), "growing").unwrap();
        std::fs::write(world.working().join("c.webm"), "audio").unwrap();
        std::fs::write(world.working().join("b.webm"), "audio").unwrap();
        // Nothing but audio is taken, whatever else is lying there.
        std::fs::write(world.working().join("b.md"), "note").unwrap();
        std::fs::write(world.working().join("0.md.0.tmp"), "half a note").unwrap();
        assert_eq!(world.folder.next(&none), Ok(Some("b".to_string())));
        let stuck = HashSet::from(["b".to_string()]);
        assert_eq!(world.folder.next(&stuck), Ok(Some("c".to_string())));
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
        let working = world.working().to_path_buf();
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
        assert_eq!(world.files(), ["recordings/a.md", "recordings/a.webm"]);
    }

    /// A saved recording `id` with audio and a note that says `recording`
    /// with `text`, asked to be transcribed again with the settings the
    /// file holds now.
    fn again(world: &World, id: &str, recording: &Recording, text: &str) {
        std::fs::write(world.recordings().join(format!("{id}.webm")), "audio").unwrap();
        recordings::write(world.recordings(), id, recording, text).unwrap();
        world.worker.again(id, world.hands.settings()).unwrap();
        assert_eq!(world.sent(), [format!("ride {id}"), "nudge".into()]);
    }

    /// What `settings.json` holds from now on.
    fn set(world: &World, settings: Result<Settings, String>) {
        *world.hands.settings.lock().unwrap() = Some(settings);
    }

    #[test]
    fn transcribing_again_moves_its_audio_back_keeps_the_note_meanwhile_and_never_pastes() {
        let world = world();
        set(&world, Ok(pasting()));
        let old = copied(
            Some("helo"),
            Some(Problem::NotPasted),
            Some("No Accessibility."),
        );
        again(&world, "a", &old, "the old text");
        assert_eq!(world.files(), ["recordings/a.md", "working/a.webm"]);
        assert_eq!(world.note("a"), Some((old, "the old text".into())));

        // A second press finds the worker has it: it changes nothing.
        assert_eq!(world.worker.again("a", Ok(pasting())), Ok(()));
        assert_eq!(world.sent(), ["ride a", "nudge"], "sent once");
        assert_eq!(world.files(), ["recordings/a.md", "working/a.webm"]);

        world.run(vec![]);
        // Copied, never pasted, though paste is on.
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), SAID.into()))
        );
        assert_eq!(
            world.hands.steps(),
            ["transcribe a", &format!("deliver {SAID}")]
        );
        assert_eq!(world.files(), ["recordings/a.md", "recordings/a.webm"]);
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
        assert_eq!(world.folder.delete(ANCIENT), Err(BUSY.into()));
        assert_eq!(world.folder.delete_older(1, 10 * DAY), Ok(vec![]));
        let both = [
            format!("recordings/{ANCIENT}.md"),
            format!("working/{ANCIENT}.webm"),
        ];
        assert_eq!(world.files(), both);

        world.run(vec![]);
        assert_eq!(world.folder.latest_text(), Ok(SAID.into()));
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
        world.run(vec![]);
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
        world.run(vec![]);
        assert_eq!(world.note("a"), Some((failed, "hello".into())));

        // A panic is a failure too.
        world.hands.hear("a", || panic!("the model crashed"));
        again(&world, "a", &old, "hello");
        world.run(vec![]);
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
        world.run(vec![]);
        assert!(matches!(
            world.note("a"),
            Some((Recording::Kept { original: Some(raw), .. }, text))
                if raw == "only words" && text.is_empty()
        ));

        world.worker.again("a", Err("bad settings".into())).unwrap();
        world.run(vec![]);
        assert!(matches!(
            world.note("a"),
            Some((Recording::Failed { original: Some(raw), .. }, text))
                if raw == "only words" && text.is_empty()
        ));

        world.hands.hear("a", || said(SAID));
        world.worker.again("a", Ok(Settings::default())).unwrap();
        world.run(vec![]);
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
        world.run(vec![]);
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
        world.run(vec![]);
        ended(kept(Problem::NoSpeech));

        set(&world, Ok(no_transcriber()));
        again(&world, "a", &old, "hello");
        world.run(vec![]);
        ended(kept(Problem::NoTranscriber));

        set(&world, Err("settings.json could not be read".into()));
        again(&world, "a", &old, "hello");
        world.run(vec![]);
        ended(Recording::Failed {
            duration_ms: 4200,
            original: Some("helo".into()),
            problem: Problem::NotTranscribed,
            reason: "settings.json could not be read".into(),
        });

        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn at_launch_what_was_handed_over_is_finished_copied_and_old_recordings_deleted() {
        let world = world();
        // Quit while recording, the recorder finished the file in place.
        std::fs::write(world.folder.recording_path("a"), "audio").unwrap();
        // Handed over, and not yet taken.
        std::fs::write(world.working().join("b.webm"), "audio").unwrap();
        // Being transcribed again: its audio in `working/`, its old note
        // where it always is.
        std::fs::write(world.working().join("c.webm"), "audio").unwrap();
        let old = Recording::Pasted {
            duration_ms: 900,
            original: None,
            problem: None,
            reason: None,
        };
        recordings::write(world.recordings(), "c", &old, "the old text").unwrap();
        recordings::write(
            world.recordings(),
            ANCIENT,
            &copied(None, None, None),
            "old",
        )
        .unwrap();
        *world.hands.settings.lock().unwrap() = Some(Ok(Settings {
            output_paste: true,
            ..keeping_a_week()
        }));

        // As `start` does, before the microphone can record.
        assert_eq!(world.folder.recover(), Ok(vec!["a".to_string()]));
        world.run(vec![]);
        // Copied, never pasted: the person is somewhere else by now. The
        // recording under way at the quit is not among them.
        assert_eq!(
            world.hands.steps(),
            [
                "transcribe b",
                &format!("deliver {SAID}"),
                "transcribe c",
                &format!("deliver {SAID}"),
            ]
        );
        assert_eq!(world.note("b"), Some((unsaid(), SAID.into())));
        assert_eq!(
            world.note("c").unwrap().0,
            Recording::Copied {
                duration_ms: 900,
                original: None,
                problem: None,
                reason: None
            }
        );
        assert_eq!(world.note(ANCIENT), None);
        assert_eq!(
            world.files(),
            [
                "recordings/a.webm",
                "recordings/b.md",
                "recordings/b.webm",
                "recordings/c.md",
                "recordings/c.webm",
            ]
        );
    }

    /// Audio left recording by a session that ended may be one the person
    /// cancelled, whose delete failed: it is kept and listed, and goes
    /// nowhere until Transcribe is pressed.
    #[test]
    fn what_a_session_left_recording_is_listed_untranscribed_until_asked() {
        let world = world();
        std::fs::write(world.folder.recording_path("a"), "audio").unwrap();
        assert_eq!(world.folder.recover(), Ok(vec!["a".to_string()]));
        assert!(world.sent().is_empty());
        world.run(vec![]);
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
        world.run(vec![]);
        assert_eq!(world.note("a"), Some((unsaid(), SAID.into())));
    }

    /// A recording whose audio cannot be moved into `recordings/` is not
    /// taken again that session, so it is not transcribed over and over,
    /// and the recordings after it are still finished. Its note is written: it is listed as transcribing, with
    /// its text, and the next launch finishes it, copied.
    #[test]
    fn a_recording_whose_audio_cannot_move_is_taken_once_a_session() {
        let world = world();
        // Its audio cannot move: a folder stands where it would go.
        let blocked = world.recordings().join("a.webm");
        std::fs::create_dir_all(blocked.join("in the way")).unwrap();
        std::fs::write(world.working().join("a.webm"), "audio").unwrap();
        std::fs::write(world.working().join("b.webm"), "audio").unwrap();
        world.run(vec![Work::Nudge, Work::Nudge]);
        assert_eq!(
            world.hands.steps(),
            [
                "transcribe a",
                &format!("deliver {SAID}"),
                "transcribe b",
                &format!("deliver {SAID}"),
            ]
        );
        assert!(world.files().contains(&"working/a.webm".to_string()));
        let listed = world.folder.list().unwrap();
        let busy = transcribing("a", 0, SAID);
        assert_eq!((&listed[0].note, &listed[0].text), (&busy.note, &busy.text));

        // The next launch finishes it, once the way is clear.
        std::fs::remove_dir_all(&blocked).unwrap();
        world.run(vec![]);
        assert_eq!(world.note("a"), Some((unsaid(), SAID.into())));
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
        assert_eq!(world.files(), ["recordings/b.md"]);
    }

    #[test]
    fn a_delete_is_not_a_step() {
        let world = world();
        world.finish(world.recorded("a"));
        world.hands.log.lock().unwrap().clear();
        world.folder.delete("a").unwrap();
        // Not a step of a recording: the pill shows nothing of it.
        assert_eq!(world.hands.log(), ["changed"]);
        assert!(world.files().is_empty());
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
        recordings::write(
            world.recordings(),
            ANCIENT,
            &copied(None, None, None),
            "old",
        )
        .unwrap();
        *world.hands.settings.lock().unwrap() = Some(Ok(keeping_a_week()));

        world.folder.recover().unwrap();
        world.run(vec![]);

        assert!(world.files().is_empty());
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
        assert_eq!(world.folder.delete_older(7, now).unwrap(), [done]);
        assert_eq!(world.folder.count_older(7, now), Ok(0));
        assert_eq!(world.folder.delete_older(7, now).unwrap(), [""; 0]);
        // One event for the sweep, and none for a sweep that deleted nothing.
        assert_eq!(world.hands.log(), ["changed"]);
        assert_eq!(
            world.files(),
            [
                "recordings/sample.md".to_string(),
                format!("working/{queued}.webm")
            ]
        );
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
        std::fs::write(world.folder.data.join("dictionary.txt"), "alpha -> beta\nbeta -> gamma").unwrap();
        world.hands.hear("a", || said("alpha send this tomorrow"));
        let mut job = world.recorded("a");
        job.settings = Ok(Settings {
            output_paste: true,
            cleanup_provider: crate::settings::CleanupProvider::Epicenter,
            ..Settings::default()
        });
        world.finish(job);
        let expected = std::env::var("WHISPERING_EXPECTED").unwrap();
        let deliveries: Vec<_> = world.hands.log().into_iter()
            .filter(|line| line.starts_with("deliver ")).collect();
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
    fn reveal_prefers_words_then_audio_and_stays_in_recordings() {
        let world = world();
        let reveal = |id, words| world.folder.reveal_path(id, words);
        let audio = world.recordings().join("a.webm");
        let note = world.recordings().join("a.md");
        assert!(reveal("../settings", true).is_err());
        assert!(reveal("a", true).is_err());
        std::fs::write(&audio, "audio").unwrap();
        assert_eq!(reveal("a", true).unwrap(), audio);
        std::fs::write(&note, "words").unwrap();
        assert_eq!(reveal("a", true).unwrap(), note);
        assert_eq!(reveal("a", false).unwrap(), audio);
        std::fs::rename(&audio, world.working().join("a.webm")).unwrap();
        assert_eq!(reveal("a", true).unwrap_err(), BUSY);
        std::fs::remove_file(world.working().join("a.webm")).unwrap();
        assert_eq!(reveal("a", false).unwrap(), note);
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
