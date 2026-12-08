//! The worker: finishes recordings one at a time, oldest first. The folder
//! is the state, and a rename is each hand-over, so nothing holds a lock
//! over the folder and nothing coordinates with the worker:
//!
//! ```txt
//! working/<id>.recording.webm   the microphone is writing it
//! working/<id>.webm             handed over: the worker's to finish
//! recordings/<id>.md + .webm    finished; changed only by the person
//! ```
//!
//! A recording the microphone has stopped is renamed from its recording
//! name to `<id>.webm` (`Worker::hand_over`, from `microphone.rs`), and the
//! worker is nudged. It takes the oldest `<id>.webm` in `working/` (an id
//! starts with its time), transcribes it with the dictionary's hints and
//! replacements, cleans it up, puts the text on the clipboard and pastes it
//! when that is asked for and allowed, then writes the note `<id>.md` with
//! the outcome in `working/` and moves the audio, then the note, into
//! `recordings/`. What it is doing meanwhile (transcribing, cleaning up) is
//! said to the windows and never written. Transcribing again moves both
//! files back to `working/` (`Worker::again`), so a second press finds
//! nothing to move.
//!
//! The settings are read once, when a recording starts, and ride with it:
//! its job is sent to the worker on its channel before the rename, and the
//! worker keeps the jobs it has been sent, by id, until it takes the
//! recording. One it finds with none (left by a session that quit) is read
//! with the settings as they are then, and is copied, never pasted, as a
//! retry is. Retention reads them afresh, once, at launch; choosing fewer
//! days deletes what is older then (`recordings_delete_older`).
//!
//! Every change to `recordings/` emits `recordings-changed` with the id (a
//! retention sweep emits one, with no id). Each step of a recording carries
//! what it is doing or how it ended, so the pill follows a recording
//! without reading the folder; every other window reads the notes.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_epicenter_recorder::EndedReason;
use tokio::sync::{mpsc, oneshot};

use crate::audio::AudioSource;
use crate::cleanup::{self, Cleanup};
use crate::dictionary::Transcript;
use crate::recordings::{self, Listed, Problem, Recording};
use crate::settings::{Settings, Transcriber};
use crate::{files, keys, local, paste, servers};

/// The event a change sends to every window, with `RecordingChanged`.
pub const RECORDINGS_CHANGED: &str = "recordings-changed";

/// Which recording changed: its id, or null when a retention sweep deleted
/// recordings. A screen reads the notes themselves.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct RecordingChanged {
    pub id: Option<String>,
    /// What the recording is doing, or how it ended, when this is a step of
    /// a new recording or of a retry: the pill shows it. Null for every
    /// other change (an edit, a delete, a sweep).
    pub note: Option<Step>,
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

impl From<local::LocalError> for Unheard {
    fn from(error: local::LocalError) -> Self {
        match error {
            local::LocalError::ModelMissing { message } => Self {
                problem: Problem::NoModel,
                message,
            },
            local::LocalError::NoAudio { message } | local::LocalError::Failed { message } => {
                Self {
                    problem: Problem::NotTranscribed,
                    message,
                }
            }
        }
    }
}

/// A recording for the worker to finish: what rides with it, sent to the
/// worker before its hand-over, until the worker takes it.
#[derive(Debug, Clone)]
pub struct Job {
    pub id: String,
    pub duration_ms: u32,
    /// Why the microphone ended it, when no one asked it to stop.
    pub ended: Option<Ended>,
    /// The settings when it started recording (or, transcribed again, when
    /// that was asked), or why they could not be read.
    pub settings: Result<Settings, String>,
}

/// What the worker takes from its channel.
pub enum Work {
    /// The job of a recording about to be handed over or taken back. It is
    /// sent before the rename, so the worker has it once it can find the
    /// file.
    Ride(Job),
    /// Look in `working/`: a recording was handed over or taken back.
    Nudge,
    /// The text of an audio file, for the `whispering` command: transcribed
    /// and cleaned up, never saved, copied or pasted.
    File {
        path: String,
        settings: Result<Settings, String>,
        reply: oneshot::Sender<Result<String, String>>,
    },
}

/// Tells the windows a recording changed.
type Tell = Box<dyn Fn(RecordingChanged) + Send + Sync>;

/// `recordings/` and `working/`. Every change to `recordings/` says which
/// recording it was.
pub struct Folder {
    recordings: PathBuf,
    working: PathBuf,
    tell: Tell,
}

/// Move `name` from `from` to `to`. False when it is not in `from`.
fn move_file(from: &Path, to: &Path, name: &str) -> Result<bool, String> {
    match std::fs::rename(from.join(name), to.join(name)) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && !from.join(name).exists() => {
            Ok(false)
        }
        Err(error) => Err(format!("{name} could not be moved: {error}")),
    }
}

impl Folder {
    /// The folders in `data`, the app's data directory.
    pub fn new(data: &Path, tell: Tell) -> Self {
        Self {
            recordings: data.join(files::RECORDINGS),
            working: data.join(files::WORKING),
            tell,
        }
    }

    fn tell(&self, id: Option<&str>, note: Option<Step>) {
        (self.tell)(RecordingChanged {
            id: id.map(str::to_string),
            note,
        });
    }

    /// Say what the recording `id` is doing now.
    fn step(&self, id: &str, progress: Progress) {
        self.tell(Some(id), Some(Step::Working(progress)));
    }

    fn has(dir: &Path, id: &str, extension: &str) -> bool {
        recordings::is_id(id) && dir.join(format!("{id}.{extension}")).exists()
    }

    /// Where the microphone writes the recording `id` while it records
    /// (the recorder plugin names it so).
    pub fn recording_path(&self, id: &str) -> PathBuf {
        self.working.join(format!("{id}.recording.webm"))
    }

    /// Hand over the recording the microphone just stopped: its audio is
    /// renamed to `<id>.webm`, which is the hand-over itself, and the
    /// windows hear it is transcribing. A rename that fails says nothing is
    /// under way, and leaves the audio under its recording name, which the
    /// next launch moves into `recordings/` (`recover`).
    fn hand_over(&self, id: &str, duration_ms: u32) -> Result<(), String> {
        std::fs::rename(self.recording_path(id), self.working.join(format!("{id}.webm")))
            .map_err(|error| {
                format!("The recording could not be handed over to be transcribed ({error}). Its audio is kept, and is in the list when Whispering next opens, to transcribe.")
            })?;
        // Said before the nudge, so it comes before every step the worker
        // says of this recording, and before the microphone says idle.
        self.step(id, Progress::Transcribing { duration_ms });
        Ok(())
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

    /// The length of the saved recording `id`, to transcribe it again. None
    /// when its audio is in `working/` already: a second press of
    /// Transcribe, which changes nothing. Refused for a recording with no
    /// audio.
    fn retry_length(&self, id: &str) -> Result<Option<u32>, String> {
        if !recordings::is_id(id) {
            return Err(format!("{id:?} is not a recording's id"));
        }
        if !Self::has(&self.recordings, id, "webm") {
            if Self::has(&self.working, id, "webm") {
                return Ok(None);
            }
            return Err("This recording has no audio to transcribe.".to_string());
        }
        // Its note may have been left in `working/` (`list`).
        let note = match recordings::read(&self.recordings, &[id.to_string()])?.pop() {
            Some(note) => Some(note),
            None => recordings::read(&self.working, &[id.to_string()])?.pop(),
        };
        Ok(Some(note.map_or(0, |note| note.recording.duration_ms())))
    }

    /// Take the saved recording `id` back to `working/` to transcribe
    /// again: its note and then its audio move, so the note's text and
    /// status stay until the outcome replaces them, and the list shows it
    /// as transcribing meanwhile (`list`). Said once both have moved, so
    /// the list read then finds it in `working/`. A note already in
    /// `working/` (left there, `list`) stays, and only the audio moves.
    /// Audio deleted in the meantime is refused, and nothing busy is said.
    fn take_back(&self, id: &str, duration_ms: u32) -> Result<(), String> {
        let moved = std::fs::create_dir_all(&self.working)
            .map_err(|error| format!("{} could not be made: {error}", self.working.display()))
            .and_then(|()| move_file(&self.recordings, &self.working, &format!("{id}.md")))
            .and_then(|_| move_file(&self.recordings, &self.working, &format!("{id}.webm")))
            .and_then(|audio| {
                audio.then_some(()).ok_or_else(|| {
                    "This recording is not in the list now: it was deleted.".to_string()
                })
            });
        match moved {
            Ok(_) => {
                self.step(id, Progress::Transcribing { duration_ms });
                Ok(())
            }
            Err(message) => {
                self.tell(Some(id), None);
                Err(message)
            }
        }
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

    /// Write how the recording `id` ended to its note in `working/`, with
    /// `text` or the body the note has, then move its audio and its note
    /// into `recordings/`, and say so. A note that cannot be written leaves
    /// the audio to be moved alone: the words matter more than the note.
    fn file_away(&self, id: &str, recording: &Recording, text: Option<&str>) -> Result<(), String> {
        if let Err(message) = recordings::update(&self.working, id, recording, text) {
            log::warn!("{message}");
        }
        let moved = std::fs::create_dir_all(&self.recordings)
            .map_err(|error| format!("{} could not be made: {error}", self.recordings.display()))
            .and_then(|()| move_file(&self.working, &self.recordings, &format!("{id}.webm")))
            .and_then(|_| move_file(&self.working, &self.recordings, &format!("{id}.md")));
        self.tell(Some(id), Some(Step::Ended(recording.clone())));
        moved.map(drop)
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
            match std::fs::rename(entry.path(), self.recordings.join(format!("{id}.webm"))) {
                Ok(()) => kept.push(id.to_string()),
                Err(error) => log::warn!("Recording {id} could not be moved into the list: {error}"),
            }
        }
        Ok(kept)
    }

    /// Replace the text of the recording `id` with a person's own. Only the
    /// body changes; audio with no note gets one, as `copied`.
    pub fn edit(&self, id: &str, text: &str) -> Result<(), String> {
        let recording = match recordings::read(&self.recordings, &[id.to_string()])?.pop() {
            Some(note) => note.recording,
            None if Self::has(&self.recordings, id, "webm") => Recording::Copied {
                duration_ms: 0,
                original: None,
                problem: None,
                reason: None,
            },
            None => {
                return Err(
                    "This recording is not in the list now: it was deleted, or is being transcribed again."
                        .to_string(),
                )
            }
        };
        recordings::write(&self.recordings, id, &recording, text)?;
        self.tell(Some(id), None);
        Ok(())
    }

    /// Delete the recording `id` from `recordings/`, note and audio, and a
    /// note of it left in `working/` with no audio beside it (`list`).
    /// Refused when none is there: one being transcribed again has its
    /// audio in `working/`. A delete that failed says the recording changed
    /// too: its audio may be gone.
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let removed = self.remove(id);
        self.tell(Some(id), None);
        removed
    }

    fn remove(&self, id: &str) -> Result<(), String> {
        let saved = recordings::remove(&self.recordings, id, &["webm", "md"])?;
        let left = !Self::has(&self.working, id, "webm")
            && recordings::remove(&self.working, id, &["md"])?;
        if !saved && !left {
            return Err(
                "This recording is not in the list now: it was deleted, or is being transcribed again."
                    .to_string(),
            );
        }
        Ok(())
    }

    /// The recordings made more than `keep_days` days before `now`
    /// (milliseconds since 1970): what retention deletes. Only names in
    /// `recordings/` are read, so nothing the worker has is among them.
    fn older(&self, keep_days: u32, now: i64) -> Result<Vec<String>, String> {
        if keep_days == 0 {
            return Err("Recordings are kept for at least one day.".to_string());
        }
        Ok(recordings::ids(&self.recordings)?
            .into_keys()
            .filter(|id| recordings::is_older(id, keep_days, now))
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
            .try_for_each(|id| recordings::remove(&self.recordings, id, &["webm", "md"]).map(drop));
        if !old.is_empty() {
            self.tell(None, None);
        }
        removed.map(|()| old)
    }

    /// Every finished recording, oldest first, with its current status,
    /// and every one being transcribed again, as transcribing with the text
    /// it had: its note and audio are in `working/`, which a new
    /// recording's note is only for the moment before it moves. A note in
    /// `working/` with no audio beside it is under way nowhere (a crash or
    /// a failed move left it): it is listed as it says, so Delete removes
    /// it, unless `recordings/` has the recording, which is then listed as
    /// `recordings/` has it, as is one in both folders (a retry whose audio
    /// could not move). Retry or Delete settles either.
    pub fn list(&self) -> Result<Vec<Listed>, String> {
        let mut listed: BTreeMap<String, Listed> = recordings::list(&self.recordings)?
            .into_iter()
            .map(|listed| (listed.id.clone(), listed))
            .collect();
        for mut working in recordings::list(&self.working)? {
            let Some(Step::Ended(note)) = &working.note else {
                continue;
            };
            if working.audio {
                let duration_ms = note.duration_ms();
                working.note = Some(Step::Working(Progress::Transcribing { duration_ms }));
            }
            listed.entry(working.id.clone()).or_insert(working);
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
    // A recording whose files could not be moved into `recordings/` is not
    // taken again this session, so it is never transcribed over and over,
    // until its job is sent again (a retry).
    let mut stuck = HashSet::new();
    loop {
        match folder.next(&stuck) {
            Ok(Some(id)) => {
                // A job is sent before its rename: with the file found, it
                // is in the channel by now, if it has one.
                while let Ok(sent) = work.try_recv() {
                    take(&hands, &mut riding, &mut stuck, sent).await;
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
            Ok(None) => {}
            Err(message) => log::warn!("{message}"),
        }
        match work.recv().await {
            None => break,
            Some(sent) => take(&hands, &mut riding, &mut stuck, sent).await,
        }
    }
}

/// Take what came down the channel: keep a job until its recording is
/// taken, and answer a file's text. A job sent again for a recording that
/// was stuck (a retry) makes it the worker's to take once more.
async fn take<H: Hands>(
    hands: &Arc<H>,
    riding: &mut HashMap<String, Job>,
    stuck: &mut HashSet<String>,
    work: Work,
) {
    match work {
        Work::Ride(job) => {
            stuck.remove(&job.id);
            riding.insert(job.id.clone(), job);
        }
        Work::Nudge => {}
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
/// left by a session that ended: the settings as they are now, and copied,
/// never pasted, since the person is somewhere else by now. Its length is
/// its note's, when it was being transcribed again.
fn leftover<H: Hands>(folder: &Folder, hands: &H, id: &str) -> Job {
    let duration_ms = recordings::read(&folder.working, &[id.to_string()])
        .ok()
        .and_then(|mut notes| notes.pop())
        .map_or(0, |note| note.recording.duration_ms());
    folder.step(id, Progress::Transcribing { duration_ms });
    Job {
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
/// `recordings/`. A step that panics still ends the recording, as failed. An error is why its files could not be moved.
async fn settle<H: Hands>(folder: &Arc<Folder>, hands: &Arc<H>, job: Job) -> Result<(), String> {
    let (id, duration_ms) = (job.id.clone(), job.duration_ms);
    let finishing = tauri::async_runtime::spawn(finish(folder.clone(), hands.clone(), job));
    let (recording, text) = finishing.await.unwrap_or_else(|error| {
        let failed = Recording::Failed {
            duration_ms,
            problem: Problem::NotTranscribed,
            reason: format!("Transcription stopped: {error}"),
        };
        (failed, None)
    });
    folder.file_away(&id, &recording, text.as_deref())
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
    } = job;
    // Settings that cannot be read transcribe nothing, rather than guess.
    let settings = match settings {
        Ok(settings) => settings,
        Err(reason) => {
            let failed = Recording::Failed {
                duration_ms,
                problem: Problem::NotTranscribed,
                reason,
            };
            return (failed, None);
        }
    };
    let source = AudioSource::Recording { id: id.clone() };
    let Some(heard) = hear(&*hands, &settings, source).await else {
        let kept = Recording::Kept {
            duration_ms,
            problem: ended.map_or(Problem::NoTranscriber, Problem::from),
            reason: None,
        };
        return (kept, None);
    };
    let Transcript { original, text } = match heard {
        Ok(transcript) => transcript,
        Err(Unheard { problem, message }) => {
            let failed = Recording::Failed {
                duration_ms,
                problem,
                reason: message,
            };
            return (failed, None);
        }
    };
    if original.is_empty() {
        let kept = Recording::Kept {
            duration_ms,
            problem: ended.map_or(Problem::NoSpeech, Problem::from),
            reason: None,
        };
        return (kept, None);
    }

    if cleanup::will_clean(&settings, &text) {
        folder.step(&id, Progress::Cleaning { duration_ms });
    }
    let may_paste = settings.output_paste;
    let (text, not_cleaned) = match hands.clean(settings, text.clone()).await {
        Cleanup::Cleaned { text } => (text, None),
        Cleanup::Skipped => (text, None),
        Cleanup::NotCleaned { reason } => (text, Some(reason)),
    };
    // Once the new text comes back it replaces the old, whatever comes after.
    let recording = match hands.deliver(&text, may_paste).await {
        Ok(went) => delivered(duration_ms, ended, &original, &text, not_cleaned, went),
        Err(reason) => Recording::Failed {
            duration_ms,
            problem: Problem::NotCopied,
            reason,
        },
    };
    (recording, Some(text))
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
    ) -> Result<(), String> {
        self.send(Work::Ride(Job {
            id: id.to_string(),
            duration_ms,
            ended,
            settings,
        }));
        self.folder.hand_over(id, duration_ms)?;
        self.send(Work::Nudge);
        Ok(())
    }

    /// Transcribe the saved recording `id` again: it moves back to
    /// `working/` and takes its turn as a new recording does, with the
    /// settings read now. Its text is copied and never pasted, since the
    /// person may be in another app by now. A try that cannot transcribe
    /// keeps the text it had; once the new text comes back it replaces the
    /// old, whatever comes after. A refusal (it has no audio) is answered
    /// to whoever asked. One already being transcribed is not in
    /// `recordings/` to move, so a second press changes nothing.
    pub fn again(&self, id: &str, settings: Result<Settings, String>) -> Result<(), String> {
        let settings = settings.map(|settings| Settings {
            output_paste: false,
            ..settings
        });
        let Some(duration_ms) = self.folder.retry_length(id)? else {
            return Ok(());
        };
        self.send(Work::Ride(Job {
            id: id.to_string(),
            duration_ms,
            ended: None,
            settings,
        }));
        self.folder.take_back(id, duration_ms)?;
        self.send(Work::Nudge);
        Ok(())
    }

    /// The text of the audio file at `path`, an absolute one, transcribed
    /// and cleaned up as a recording is, once the worker is free. Empty
    /// when no speech was heard. It saves, copies and pastes nothing.
    /// `settings` are the ones read now.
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
    let settings = settings_now(&app);
    files::blocking(move || worker.again(&id, settings)).await
}

/// Every finished recording, oldest first, with its time, current status,
/// text and whether its audio is there.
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
/// text changes.
#[tauri::command]
#[specta::specta]
pub async fn recording_edit(
    worker: State<'_, Worker>,
    id: String,
    text: String,
) -> Result<(), String> {
    on_folder(&worker, move |folder| folder.edit(&id, &text)).await
}

/// Delete the recording `id`, note and audio.
#[tauri::command]
#[specta::specta]
pub async fn recording_delete(worker: State<'_, Worker>, id: String) -> Result<(), String> {
    on_folder(&worker, move |folder| folder.delete(&id)).await
}

/// Delete every finished recording made more than `keep_days` days ago,
/// note and audio. Answers how many went.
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
                let id = changed.id.as_deref().unwrap_or("by retention");
                // A step says what it is.
                let said = match &changed.note {
                    Some(note) => format!(": {}", serde_json::json!(note)["status"]),
                    None => String::new(),
                };
                log.lock().unwrap().push(format!("changed {id}{said}"));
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
            self.worker
                .hand_over(&job.id, job.duration_ms, job.ended, job.settings)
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
                    Work::Nudge => "nudge".to_string(),
                    Work::File { path, .. } => format!("file {path}"),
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
        assert!(world.folder.list().unwrap().is_empty());
        assert_eq!(world.hands.log(), ["changed a: \"transcribing\""]);
        // Its job is sent ahead of the rename, and the nudge after it.
        assert_eq!(world.sent(), ["ride a", "nudge"]);

        // Audio the recorder never made cannot be handed over: no nudge,
        // and nothing said to be under way.
        assert!(world.hand_over(job("b", Settings::default())).is_err());
        assert_eq!(world.sent(), ["ride a", "nudge", "ride b"]);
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
                Some(Problem::NotPasted),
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
        std::fs::write(world.working().join("b.md"), "note").unwrap();
        std::fs::write(world.working().join("0.md.0.tmp"), "half a note").unwrap();
        assert_eq!(world.folder.next(&none), Ok(Some("b".to_string())));
        let stuck = HashSet::from(["b".to_string()]);
        assert_eq!(world.folder.next(&stuck), Ok(Some("c".to_string())));
    }

    #[test]
    fn server_and_local_errors_name_what_settings_can_repair() {
        use crate::local::LocalError;
        use crate::servers::ServerError;
        let message = || "said".to_string();
        let problem = |unheard: Unheard| unheard.problem;
        assert_eq!(
            problem(ServerError::Unauthorized { message: message() }.into()),
            Problem::NoKey
        );
        assert_eq!(
            problem(ServerError::Unreachable { message: message() }.into()),
            Problem::NotTranscribed
        );
        assert_eq!(
            problem(LocalError::ModelMissing { message: message() }.into()),
            Problem::NoModel
        );
        assert_eq!(
            Unheard::from(LocalError::Failed { message: message() }),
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
            cleanup_enabled: true,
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
                    Some(Problem::NotCleaned),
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
                problem: Problem::DiskFull,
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
            delivered(1, None, "a", "a", Some("slow".into()), Delivered::Pasted),
            Recording::Pasted {
                duration_ms: 1,
                original: None,
                problem: Some(Problem::NotCleaned),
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
                problem: Problem::NoTranscriber,
                reason: None
            }
        );
        world.hands.hear("b", || said(""));
        world.finish(world.recorded("b"));
        assert_eq!(
            world.note("b").unwrap().0,
            Recording::Kept {
                duration_ms: 4200,
                problem: Problem::NoSpeech,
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
                problem: Problem::NotTranscribed,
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
                    problem: Problem::NotCopied,
                    reason: "The clipboard is busy".into()
                },
                SAID.into()
            ))
        );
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
    /// with `text`, asked to be transcribed again while paste is on.
    fn again(world: &World, id: &str, recording: &Recording, text: &str) {
        again_with(world, id, recording, text, Ok(pasting()));
    }

    /// As `again`, with the settings read as Transcribe is pressed.
    fn again_with(
        world: &World,
        id: &str,
        recording: &Recording,
        text: &str,
        settings: Result<Settings, String>,
    ) {
        std::fs::write(world.recordings().join(format!("{id}.webm")), "audio").unwrap();
        recordings::write(world.recordings(), id, recording, text).unwrap();
        world.worker.again(id, settings).unwrap();
        assert_eq!(world.sent(), [format!("ride {id}"), "nudge".into()]);
    }

    #[test]
    fn transcribing_again_moves_both_back_keeps_the_text_meanwhile_and_never_pastes() {
        let world = world();
        let old = copied(
            Some("helo"),
            Some(Problem::NotPasted),
            Some("No Accessibility."),
        );
        again(&world, "a", &old, "the old text");
        assert_eq!(world.files(), ["working/a.md", "working/a.webm"]);
        let note = recordings::read(world.working(), &["a".to_string()]).unwrap();
        assert_eq!(note[0].text, "the old text");

        // A second press finds nothing to move: it changes nothing.
        assert_eq!(world.worker.again("a", Ok(pasting())), Ok(()));
        assert_eq!(world.sent(), ["ride a", "nudge"], "sent once");
        assert_eq!(world.files(), ["working/a.md", "working/a.webm"]);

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

    /// While it is transcribed again, a recording stays in the list as
    /// transcribing, with the text it had, and is not in `recordings/` to
    /// delete or edit.
    #[test]
    fn a_recording_transcribed_again_stays_listed_as_transcribing_and_cannot_be_deleted_or_edited() {
        let world = world();
        again(&world, "a", &copied(None, None, None), "the old text");
        let transcribing = super::Step::Working(Progress::Transcribing { duration_ms: 4200 });
        assert_eq!(
            world.folder.list().unwrap(),
            [Listed {
                id: "a".into(),
                at: None,
                note: Some(transcribing),
                text: "the old text".into(),
                audio: true,
            }]
        );
        assert!(world.folder.delete("a").is_err());
        assert!(world.folder.edit("a", "typed").is_err());
        assert_eq!(world.files(), ["working/a.md", "working/a.webm"]);

        world.run(vec![]);
        let listed = world.folder.list().unwrap();
        assert_eq!(
            (listed[0].note.clone(), listed[0].text.as_str()),
            (Some(super::Step::Ended(copied(None, None, None))), SAID)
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

    /// Once the new text comes back it replaces the old, whatever comes
    /// after: here the clipboard refuses it, and the note holds it.
    #[test]
    fn a_retry_whose_copy_fails_is_failed_with_the_new_text() {
        let world = world();
        again(&world, "a", &copied(None, None, None), "the old text");
        *world.hands.delivers.lock().unwrap() = Some(Err("The clipboard is busy".into()));
        world.run(vec![]);
        assert_eq!(
            world.note("a"),
            Some((
                Recording::Failed {
                    duration_ms: 4200,
                    problem: Problem::NotCopied,
                    reason: "The clipboard is busy".into()
                },
                SAID.into()
            ))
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
        // Each try ends in the note, with the text it had.
        let ended = |recording: Recording| {
            assert_eq!(world.note("a"), Some((recording, "hello".into())));
        };

        world.hands.hear("a", || said(""));
        again(&world, "a", &old, "hello");
        world.run(vec![]);
        ended(kept(Problem::NoSpeech));

        again_with(&world, "a", &old, "hello", Ok(no_transcriber()));
        world.run(vec![]);
        ended(kept(Problem::NoTranscriber));

        let unread = Err("settings.json could not be read".into());
        again_with(&world, "a", &old, "hello", unread);
        world.run(vec![]);
        ended(Recording::Failed {
            duration_ms: 4200,
            problem: Problem::NotTranscribed,
            reason: "settings.json could not be read".into(),
        });

        assert!(world.hands.delivered_nothing());
    }

    #[test]
    fn at_launch_what_was_handed_over_is_finished_as_retries_and_old_recordings_deleted() {
        let world = world();
        // Quit while recording, the recorder finished the file in place.
        std::fs::write(world.folder.recording_path("a"), "audio").unwrap();
        // Handed over, and not yet taken.
        std::fs::write(world.working().join("b.webm"), "audio").unwrap();
        // Being transcribed again, with its old note.
        std::fs::write(world.working().join("c.webm"), "audio").unwrap();
        let old = Recording::Pasted {
            duration_ms: 900,
            original: None,
            problem: None,
            reason: None,
        };
        recordings::write(world.working(), "c", &old, "the old text").unwrap();
        recordings::write(
            world.recordings(),
            ANCIENT,
            &copied(None, None, None),
            "old",
        )
        .unwrap();
        *world.hands.settings.lock().unwrap() = Some(Settings {
            output_paste: true,
            ..keeping_a_week()
        });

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

    /// A crash or a failed move can leave a recording's note in `working/`
    /// with its audio in `recordings/`. Nothing is transcribing it, so it is
    /// not listed as transcribing, and Delete or Retry settles it.
    #[test]
    fn a_note_left_in_working_with_no_audio_beside_it_can_be_deleted_or_retried() {
        let world = world();
        let left = |id: &str| {
            std::fs::write(world.recordings().join(format!("{id}.webm")), "audio").unwrap();
            recordings::write(world.working(), id, &copied(None, None, None), "the old text")
                .unwrap();
        };
        left("a");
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
        world.folder.delete("a").unwrap();
        assert!(world.files().is_empty());

        // Retried instead: the audio moves back beside its note.
        left("b");
        world.worker.again("b", Ok(Settings::default())).unwrap();
        assert_eq!(world.files(), ["working/b.md", "working/b.webm"]);
        world.run(vec![]);
        assert_eq!(
            world.note("b"),
            Some((copied(None, None, None), SAID.into()))
        );
        assert_eq!(world.files(), ["recordings/b.md", "recordings/b.webm"]);

        // A note left with no audio anywhere is listed as it says, and
        // Delete removes it.
        recordings::write(world.working(), "c", &copied(None, None, None), "words").unwrap();
        let listed = world.folder.list().unwrap();
        assert_eq!(
            (listed[1].note.clone(), listed[1].audio),
            (Some(super::Step::Ended(copied(None, None, None))), false)
        );
        world.folder.delete("c").unwrap();
        assert_eq!(world.files(), ["recordings/b.md", "recordings/b.webm"]);
    }

    /// A recording whose files could not be moved is not taken again that
    /// session, until its job is sent again: a retry makes it the worker's
    /// once more.
    #[test]
    fn a_stuck_recording_is_taken_again_when_its_job_is_sent_again() {
        let world = world();
        // Its audio cannot move: a folder stands where it would go.
        let blocked = world.recordings().join("a.webm");
        std::fs::create_dir_all(blocked.join("in the way")).unwrap();
        std::fs::write(world.working().join("a.webm"), "audio").unwrap();
        let (send, queue) = mpsc::unbounded_channel();
        // While the first try runs, the job is sent again, then the way is
        // cleared on the second.
        let again = Mutex::new(Some(send));
        let tries = std::sync::atomic::AtomicU32::new(0);
        world.hands.hear("a", move || {
            if tries.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                let send = again.lock().unwrap().take().unwrap();
                send.send(Work::Ride(job("a", Settings::default()))).unwrap();
                send.send(Work::Nudge).unwrap();
                return said("the first try");
            }
            std::fs::remove_dir_all(&blocked).unwrap();
            said("the second try")
        });
        tauri::async_runtime::block_on(run(world.folder.clone(), world.hands.clone(), queue));
        assert_eq!(
            world.hands.steps(),
            [
                "transcribe a",
                "deliver the first try",
                "transcribe a",
                "deliver the second try"
            ]
        );
        assert_eq!(world.note("a").unwrap().1, "the second try");
        assert_eq!(world.files(), ["recordings/a.md", "recordings/a.webm"]);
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

    /// A crash between the worker's last two moves leaves audio with no
    /// note in `recordings/`: Transcribe gives it one.
    #[test]
    fn audio_with_no_note_can_be_transcribed_again() {
        let world = world();
        std::fs::write(world.recordings().join("a.webm"), "audio").unwrap();
        world.worker.again("a", Ok(Settings::default())).unwrap();
        world.run(vec![]);
        assert_eq!(world.note("a"), Some((unsaid(), SAID.into())));
    }

    #[test]
    fn an_edit_changes_only_the_text() {
        let world = world();
        world.finish(world.recorded("a"));
        world.folder.edit("a", "typed by hand").unwrap();
        assert_eq!(
            world.note("a"),
            Some((copied(None, None, None), "typed by hand".into()))
        );
        // Audio with no note gets one, which says nothing else.
        std::fs::write(world.recordings().join("b.webm"), "audio").unwrap();
        world.folder.edit("b", "typed").unwrap();
        assert_eq!(world.note("b"), Some((unsaid(), "typed".into())));
    }

    #[test]
    fn an_edit_after_a_delete_does_not_bring_the_recording_back() {
        let world = world();
        world.finish(world.recorded("a"));
        world.folder.delete("a").unwrap();
        assert!(world.folder.edit("a", "typed").is_err());
        assert!(world.files().is_empty());
    }

    #[test]
    fn edits_and_deletes_say_which_recording_changed() {
        let world = world();
        world.finish(world.recorded("a"));
        world.hands.log.lock().unwrap().clear();
        world.folder.edit("a", "typed").unwrap();
        world.folder.delete("a").unwrap();
        // Neither is a step of a new recording: each carries no note for the pill.
        assert_eq!(world.hands.log(), ["changed a", "changed a"]);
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
        assert_eq!(world.hands.log(), ["changed by retention"]);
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
        *world.hands.settings.lock().unwrap() = Some(keeping_a_week());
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
        assert!(world.files().is_empty());
    }
}
