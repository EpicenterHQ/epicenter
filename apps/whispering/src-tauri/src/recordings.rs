//! The native recording library. SQLite owns completed outcomes and both
//! transcript versions. Audio stays in recordings/<id>.webm, including
//! interrupted captures that have no database row. Markdown is read only
//! during the first successful import of the app's own recordings folder.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::files;
use crate::worker::Step;

/// The outcome stored with a recording, tagged by `status`.
///
/// A recording carries at most one `problem`, our fixed name for the first
/// thing that went wrong; `reason` is the cause's own message, from a server
/// or the system. The status says whether and how the person got the text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Recording {
    /// The paste keys were sent. Insertion is not confirmed.
    Pasted {
        duration_ms: u32,
        /// The transcriber's own words, when the text is no longer those.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<Problem>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// Text retained without clipboard delivery, including command output.
    Transcribed {
        duration_ms: u32,
        /// The transcriber's own words, when the text is no longer those.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<Problem>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// The text reached the clipboard.
    Copied {
        duration_ms: u32,
        /// The transcriber's own words, when the text is no longer those.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<Problem>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// The audio is kept and there was nothing to deliver, with no step broken.
    Kept {
        duration_ms: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        problem: Problem,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// A step failed, and the text did not reach the person.
    Failed {
        duration_ms: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        problem: Problem,
        reason: String,
    },
}

impl Recording {
    /// How long the audio plays.
    pub fn duration_ms(&self) -> u32 {
        match self {
            Self::Pasted { duration_ms, .. }
            | Self::Copied { duration_ms, .. }
            | Self::Transcribed { duration_ms, .. }
            | Self::Kept { duration_ms, .. }
            | Self::Failed { duration_ms, .. } => *duration_ms,
        }
    }
}

/// The worker chooses at most one problem to report with each outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum Problem {
    /// The microphone went away while recording.
    MicrophoneDisconnected,
    /// The system withdrew microphone access while recording.
    MicrophoneAccessOff,
    /// The microphone's stream failed while recording.
    MicrophoneStopped,
    /// The audio could not be written to its end.
    DiskFull,
    /// Cleanup was asked to run, and the text went out without it.
    NotCleaned,
    /// Paste at the cursor was asked for and did not land.
    NotPasted,
    /// The recording held no speech.
    NoSpeech,
    /// Neither a model on this computer nor a server is set up.
    NoTranscriber,
    /// The model or the server answered an error.
    NotTranscribed,
    /// The server refused the API key.
    NoKey,
    /// The chosen model is not on this computer.
    NoModel,
    /// The clipboard refused the transcript.
    NotCopied,
}

/// Whether `id` names a recording: letters, digits, `-` and `_`, so it is
/// one file name in a folder and nothing outside it.
pub fn is_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

const SCHEMA: &str = include_str!("../../library.sql");

fn db_error(error: rusqlite::Error) -> String {
    format!("Whispering could not access {}: {error}", files::LIBRARY)
}

/// Only the app's recordings/ directory has a library in its parent.
/// In particular, never put a database in a shared temporary directory.
fn open(dir: &Path) -> Result<Connection, String> {
    let data = dir
        .parent()
        .filter(|_| dir.ends_with(files::RECORDINGS))
        .ok_or("Expected the app's recordings directory.")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not open recordings: {e}"))?;
    if !dir.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return Err("Recordings path is not a directory.".into());
    }
    let path = data.join(files::LIBRARY);
    // Closing a separately opened handle to an existing SQLite database can
    // release this process's file locks. Only ever create a new file here.
    if !path.try_exists().map_err(|e| e.to_string())? {
        let mut options = std::fs::OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.write(true).create_new(true).open(&path) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("Could not create {}: {e}", files::LIBRARY)),
        }
    }
    if !path.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
        return Err(format!("{} is not a regular file.", files::LIBRARY));
    }
    let mut db = Connection::open(path).map_err(db_error)?;
    db.pragma_update(None, "secure_delete", true)
        .map_err(db_error)?;
    if !imported(&db)? {
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        // Another opener may have finished while we waited for the write lock.
        if !imported(&tx)? {
            tx.execute_batch(SCHEMA).map_err(db_error)?;
            import_markdown(&tx, dir)?;
        }
        tx.commit().map_err(db_error)?;
    }
    Ok(db)
}

/// Creating this table commits with the import, even in an empty library.
/// Only these originals belong to Whispering when deleting a recording.
fn imported(db: &Connection) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema
                       WHERE type = 'table' AND name = 'imported_markdown')",
        [],
        |row| row.get(0),
    )
    .map_err(db_error)
}

fn import_markdown(db: &Connection, dir: &Path) -> Result<(), String> {
    db.execute_batch("CREATE TABLE imported_markdown (id TEXT PRIMARY KEY NOT NULL)")
        .map_err(db_error)?;
    for id in file_ids(dir, ".md")? {
        if contains(db, &id)? {
            continue;
        }
        let bytes = std::fs::read(dir.join(format!("{id}.md")))
            .map_err(|e| format!("{id}.md could not be imported: {e}"))?;
        let (recording, text) = parse(&String::from_utf8_lossy(&bytes));
        put(db, &id, &recording, Some(&text))?;
        db.execute("INSERT INTO imported_markdown (id) VALUES (?)", [&id])
            .map_err(db_error)?;
    }
    Ok(())
}

fn file_ids(dir: &Path, suffix: &str) -> Result<Vec<String>, String> {
    let failed = |e| format!("The recordings could not be listed: {e}");
    let mut ids = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(failed)? {
        let entry = entry.map_err(failed)?;
        let name = entry.file_name();
        let Some(id) = name.to_str().and_then(|name| name.strip_suffix(suffix)) else {
            continue;
        };
        if is_id(id) && entry.file_type().map_err(failed)?.is_file() {
            ids.push(id.to_owned());
        }
    }
    Ok(ids)
}

fn contains(db: &Connection, id: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM recordings WHERE id = ?)",
        [id],
        |row| row.get(0),
    )
    .map_err(db_error)
}

pub fn exists(dir: &Path, id: &str) -> Result<bool, String> {
    contains(&open(dir)?, id)
}

/// Compare every column on a save retry, including NULLs and the timestamp.
#[derive(PartialEq, Eq)]
pub struct Stored {
    recorded_at: Option<String>,
    duration_ms: Option<u32>,
    transcript: Option<String>,
    original: Option<String>,
    status: Option<String>,
    problem: Option<String>,
    reason: Option<String>,
}

impl Stored {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            recorded_at: row.get("recorded_at")?,
            duration_ms: row.get("duration_ms")?,
            transcript: row.get("transcript")?,
            original: row.get("original_transcript")?,
            status: row.get("status")?,
            problem: row.get("problem")?,
            reason: row.get("reason")?,
        })
    }

    fn outcome(self, id: &str) -> Result<Option<(Recording, String)>, String> {
        if self.status.is_none() && self.transcript.is_none() {
            return Ok(None);
        }
        // Use the worker's tagged enum for the exact status and problem names.
        let recording = serde_json::from_value(serde_json::json!({
            "durationMs": self.duration_ms.unwrap_or_default(),
            "original": self.original,
            "status": self.status.as_deref().unwrap_or("transcribed"),
            "problem": self.problem,
            "reason": self.reason,
        }))
        .map_err(|_| format!("Recording {id} has an invalid outcome."))?;
        Ok(Some((recording, self.transcript.unwrap_or_default())))
    }
}

fn get(db: &Connection, id: &str) -> Result<Option<Stored>, String> {
    db.query_row(
        "SELECT * FROM recordings WHERE id = ?",
        [id],
        Stored::from_row,
    )
    .optional()
    .map_err(db_error)
}

/// Audio without a saved outcome has no result to read.
pub fn read(dir: &Path, id: &str) -> Result<Option<(Recording, String)>, String> {
    if !is_id(id) {
        return Ok(None);
    }
    match get(&open(dir)?, id)? {
        Some(row) => row.outcome(id),
        None => Ok(None),
    }
}

fn iso_time(id: &str) -> Option<String> {
    recorded_at(id)?;
    Some(format!(
        "{}:{}:{}.{}Z",
        &id[..13],
        &id[14..16],
        &id[17..19],
        &id[20..23]
    ))
}

/// Startup, before capture is enabled. An interrupted or recovered take
/// appears in SQL history too, without inventing a delivery outcome.
pub fn recover(dir: &Path) -> Result<(), String> {
    let mut db = open(dir)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    {
        let mut insert = tx
            .prepare(
                "INSERT INTO recordings (id, recorded_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING",
            )
            .map_err(db_error)?;
        for id in file_ids(dir, ".webm")? {
            insert
                .execute(params![id, iso_time(&id)])
                .map_err(db_error)?;
        }
    }
    tx.commit().map_err(db_error)
}

fn put(db: &Connection, id: &str, recording: &Recording, text: Option<&str>) -> Result<(), String> {
    let fields = serde_json::json!(recording);
    let stamp = iso_time(id);
    db.execute(
        "INSERT INTO recordings
            (id, recorded_at, duration_ms, transcript, original_transcript, status, problem, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            duration_ms = excluded.duration_ms, transcript = excluded.transcript,
            original_transcript = excluded.original_transcript, status = excluded.status,
            problem = excluded.problem, reason = excluded.reason",
        params![
            id,
            stamp,
            recording.duration_ms(),
            text,
            fields["original"].as_str(),
            fields["status"].as_str(),
            fields["problem"].as_str(),
            fields["reason"].as_str()
        ],
    )
    .map_err(db_error)?;
    Ok(())
}

#[cfg(test)]
pub fn write(dir: &Path, id: &str, recording: &Recording, text: &str) -> Result<(), String> {
    save(
        dir,
        id,
        &mut recording.clone(),
        Some(text),
        Save::First(&mut None),
    )
}

/// A failed or missing read gives no permission to replace an existing row.
pub enum Save<'a> {
    First(&'a mut Option<Stored>),
    Retry(Option<&'a Stored>),
}

pub fn save(
    dir: &Path,
    id: &str,
    recording: &mut Recording,
    text: Option<&str>,
    attempt: Save,
) -> Result<(), String> {
    if !is_id(id) {
        return Err(format!("{id:?} is not a recording's id"));
    }
    let mut db = open(dir)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let old = get(&tx, id)?;
    let previous = match attempt {
        Save::First(previous) => {
            *previous = old;
            previous.as_ref()
        }
        Save::Retry(previous) => {
            if old.is_some() && previous != old.as_ref() {
                return Err(
                    "This recording changed. Copy your unsaved text before discarding it.".into(),
                );
            }
            previous
        }
    };
    // A transcription that yielded no replacement keeps both versions of the text.
    let text = match text {
        Some(text) => Some(text.trim()),
        None => {
            if let Recording::Failed { original, .. } | Recording::Kept { original, .. } = recording
            {
                *original = previous.and_then(|row| row.original.clone());
            }
            previous.and_then(|row| row.transcript.as_deref())
        }
    };
    put(&tx, id, recording, text)?;
    tx.commit().map_err(db_error)
}

fn unlink(dir: &Path, name: String) -> Result<bool, String> {
    match std::fs::remove_file(dir.join(&name)) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("{name} could not be deleted: {error}")),
    }
}

/// Update only the text the reader opened. Never recreate a deleted recording.
pub fn correct(dir: &Path, id: &str, base: &str, text: &str) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("Enter a transcript before saving.".into());
    }
    let count = open(dir)?
        .execute(
            "UPDATE recordings SET
                original_transcript = coalesce(original_transcript, transcript),
                transcript = ? WHERE id = ? AND transcript = ?",
            params![text, id, base],
        )
        .map_err(db_error)?;
    if count == 0 {
        return Err("The recording changed or was deleted. Copy your draft before closing.".into());
    }
    Ok(())
}

/// One selection or retention sweep, with an independent transaction per ID.
pub struct Deletions<'a> {
    dir: &'a Path,
    db: Option<Connection>,
}

impl<'a> Deletions<'a> {
    pub fn new(dir: &'a Path) -> Self {
        Self { dir, db: None }
    }

    /// Stage SQL deletes first. Keep the row available for retry on a file error.
    pub fn remove(&mut self, id: &str) -> Result<bool, String> {
        if !is_id(id) {
            return Err(format!("{id:?} is not a recording's id"));
        }
        let db = match &mut self.db {
            Some(db) => db,
            None => self.db.insert(open(self.dir)?),
        };
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        let row = tx
            .execute("DELETE FROM recordings WHERE id = ?", [id])
            .map_err(db_error)?;
        let legacy = tx
            .execute("DELETE FROM imported_markdown WHERE id = ?", [id])
            .map_err(db_error)?;
        if legacy > 0 {
            unlink(self.dir, format!("{id}.md"))?;
        }
        let audio = unlink(self.dir, format!("{id}.webm"))?;
        tx.commit().map_err(db_error)?;
        Ok(row > 0 || legacy > 0 || audio)
    }
}

/// A recording as it appears in the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Listed {
    pub id: String,
    /// Milliseconds since 1970, from the id. Null for ids without a time.
    pub at: Option<i64>,
    /// Saved outcome or current processing step. Null for audio without an outcome.
    pub note: Option<Step>,
    /// The current transcript, empty when there is none.
    pub text: String,
    /// Whether the audio is available for playback. Active jobs keep it reserved.
    pub audio: bool,
}

/// Include audio-only captures without loading any transcript.
pub fn ids(dir: &Path) -> Result<BTreeSet<String>, String> {
    ids_in(&open(dir)?, dir)
}

fn ids_in(db: &Connection, dir: &Path) -> Result<BTreeSet<String>, String> {
    let mut found = BTreeSet::new();
    let mut query = db.prepare("SELECT id FROM recordings").map_err(db_error)?;
    let rows = query
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(db_error)?;
    for id in rows {
        let id = id.map_err(db_error)?;
        if is_id(&id) {
            found.insert(id);
        }
    }
    found.extend(file_ids(dir, ".webm")?);
    Ok(found)
}

/// Pick the newest ID before reading text: never fall back to an older transcript.
pub fn latest(
    dir: &Path,
    exclude: impl Fn(&str) -> bool,
) -> Result<Option<(String, String)>, String> {
    let mut db = open(dir)?;
    let tx = db.transaction().map_err(db_error)?;
    let Some(id) = ids_in(&tx, dir)?.into_iter().rfind(|id| !exclude(id)) else {
        return Ok(None);
    };
    let text = match get(&tx, &id)? {
        Some(row) => row.outcome(&id)?.map(|(_, text)| text).unwrap_or_default(),
        None => String::new(),
    };
    Ok(Some((id, text)))
}

/// Merge one SQLite snapshot with available audio, oldest first.
pub fn list(dir: &Path, exclude: impl Fn(&str) -> bool) -> Result<Vec<Listed>, String> {
    let db = open(dir)?;
    let mut found = BTreeMap::new();
    for id in file_ids(dir, ".webm")? {
        if !exclude(&id) {
            found.insert(id, (true, None));
        }
    }
    let mut query = db.prepare("SELECT * FROM recordings").map_err(db_error)?;
    let mut rows = query.query([]).map_err(db_error)?;
    while let Some(row) = rows.next().map_err(db_error)? {
        let id: String = row.get("id").map_err(db_error)?;
        if !is_id(&id) || exclude(&id) {
            continue;
        }
        let outcome = Stored::from_row(row).map_err(db_error)?.outcome(&id)?;
        found.entry(id).or_default().1 = outcome;
    }
    Ok(found
        .into_iter()
        .map(|(id, (audio, outcome))| {
            let (note, text) = outcome
                .map(|(recording, text)| (Some(Step::Ended(recording)), text))
                .unwrap_or_default();
            Listed {
                at: recorded_at(&id),
                id,
                note,
                text,
                audio,
            }
        })
        .collect())
}

/// When the recording `id` was made, in milliseconds since 1970, read from
/// the id itself (`2026-10-30T22-41-05-123Z-k3x9a2f8`, as `timeId` makes
/// it); None for an id with no time in it.
pub fn recorded_at(id: &str) -> Option<i64> {
    let stamp = id.get(..25)?;
    let bytes = stamp.as_bytes();
    let shape = "dddd-dd-ddTdd-dd-dd-dddZ-";
    for (at, want) in shape.bytes().enumerate() {
        let ok = match want {
            b'd' => bytes[at].is_ascii_digit(),
            other => bytes[at] == other,
        };
        if !ok {
            return None;
        }
    }
    let number = |from: usize, to: usize| stamp[from..to].parse::<i64>().ok();
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute, second, milli) = (
        number(11, 13)?,
        number(14, 16)?,
        number(17, 19)?,
        number(20, 23)?,
    );
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    // Days from 1970-01-01 to the date, by the civil calendar.
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let of_era = y - era * 400;
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let of_cycle = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    let days = era * 146_097 + of_cycle - 719_468;
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + milli)
}

/// A new recording's id at `now` (milliseconds since 1970): the moment in
/// UTC to the millisecond, then 8 random lowercase letters and digits, so
/// two made in one millisecond differ. It is the shape core's `timeId`
/// (`packages/core/src/time.ts`) writes and `recorded_at` reads.
///
/// ```txt
/// 2026-10-30T22-41-05-123Z-k3x9a2f8
/// ```
pub fn time_id(now: i64) -> String {
    use std::hash::{BuildHasher, Hasher};
    let (days, of_day) = (now.div_euclid(86_400_000), now.rem_euclid(86_400_000));
    // The civil date `days` after 1970-01-01.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let of_era = z - era * 146_097;
    let year_of_era = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * of_year + 2) / 153;
    let day = of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    let (hour, minute) = (of_day / 3_600_000, of_day / 60_000 % 60);
    let (second, milli) = (of_day / 1000 % 60, of_day % 1000);
    // Each `RandomState` is keyed apart from the last, from the system's
    // randomness: enough to tell two ids of one millisecond apart.
    let mut random = std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish();
    let suffix: String = (0..8)
        .map(|_| {
            let digit = (random % 36) as u32;
            random /= 36;
            char::from_digit(digit, 36).unwrap_or('0')
        })
        .collect();
    format!("{year:04}-{month:02}-{day:02}T{hour:02}-{minute:02}-{second:02}-{milli:03}Z-{suffix}")
}

/// Whether the recording `id` was made more than `keep_days` days before
/// `now`, in milliseconds since 1970. An id with no time in it never is:
/// nothing says it is old.
pub fn is_older(id: &str, keep_days: u32, now: i64) -> bool {
    recorded_at(id).is_some_and(|at| at < now - i64::from(keep_days) * 86_400_000)
}

/// A note's front matter and its text. Nothing a note holds is an error:
/// front matter that is no `Recording` reads as the note from before there
/// was a status that it most likely is, whose text reached the clipboard.
fn parse(note: &str) -> (Recording, String) {
    let (lines, body) = split(note);
    let fields = fields(&lines);
    let length = fields.get("durationMs").and_then(Value::as_u64);
    let original = fields.get("original").and_then(Value::as_str);
    let legacy = Recording::Copied {
        duration_ms: length.and_then(|ms| u32::try_from(ms).ok()).unwrap_or(0),
        original: original.map(String::from),
        problem: None,
        reason: None,
    };
    let recording = serde_json::from_value(Value::Object(fields)).unwrap_or(legacy);
    (recording, body.trim().to_string())
}

fn fields(lines: &[&str]) -> Map<String, Value> {
    let mut fields = Map::new();
    for line in lines {
        let json = line.split_once(": ").map(|(_, json)| json);
        if let (Some(key), Some(Ok(value))) = (key_of(line), json.map(serde_json::from_str)) {
            // Of a key given twice, the first counts.
            fields.entry(key).or_insert(value);
        }
    }
    fields
}

/// The key of a front matter line, `key: <text>` or a bare `key:`.
fn key_of(line: &str) -> Option<&str> {
    let key = line
        .split_once(": ")
        .map_or_else(|| line.strip_suffix(':'), |(key, _)| Some(key))?;
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-');
    (!key.is_empty() && key.chars().all(plain)).then_some(key)
}

/// A note's front matter lines, without their endings, and its body. Front
/// matter opens with a first line of `---` and closes at the next; a file
/// without both is all body.
fn split(note: &str) -> (Vec<&str>, &str) {
    fn content(line: &str) -> &str {
        let line = line.strip_suffix('\n').unwrap_or(line);
        line.strip_suffix('\r').unwrap_or(line)
    }
    let mut lines = note.split_inclusive('\n');
    if lines.next().map(content) != Some("---") {
        return (Vec::new(), note);
    }
    let mut front = Vec::new();
    let mut at = note.find('\n').map_or(note.len(), |end| end + 1);
    for line in lines {
        at += line.len();
        if content(line) == "---" {
            return (front, &note[at..]);
        }
        front.push(content(line));
    }
    (Vec::new(), note)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The page reads a recording's time out of its id (`feed.ts`), and so
    /// does retention, so Rust writes exactly what `timeId` writes.
    #[test]
    fn a_new_id_is_its_moment_then_eight_random_characters() {
        // 2026-10-30T22:41:05.123Z, the example `timeId`'s documentation gives.
        let at = 1_793_400_065_123;
        let id = time_id(at);
        let (stamp, suffix) = id.split_at(25);
        assert_eq!(stamp, "2026-10-30T22-41-05-123Z-");
        assert_eq!(suffix.len(), 8);
        assert!(suffix
            .chars()
            .all(|c| c.is_ascii_digit() || c.is_ascii_lowercase()));
        assert!(is_id(&id));
        assert_ne!(id, time_id(at), "two ids of one millisecond differ");
        for at in [0, 951_782_400_000, 1_709_251_199_999, 4_102_444_800_000] {
            assert_eq!(recorded_at(&time_id(at)), Some(at));
        }
    }

    fn library() -> (tempfile::TempDir, std::path::PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join(files::RECORDINGS);
        std::fs::create_dir(&dir).unwrap();
        (root, dir)
    }

    const TEXT: &str = "Remind me to send the invoice before Friday.";

    fn copied(duration_ms: u32, original: Option<&str>) -> Recording {
        Recording::Copied {
            duration_ms,
            original: original.map(String::from),
            problem: None,
            reason: None,
        }
    }

    /// One recording of every status, with and without each optional field.
    fn every_status() -> Vec<(Recording, &'static str)> {
        vec![
            (
                Recording::Pasted {
                    duration_ms: 4200,
                    original: None,
                    problem: None,
                    reason: None,
                },
                TEXT,
            ),
            (
                Recording::Pasted {
                    duration_ms: 0,
                    original: Some("remind me to send the invoice b4 friday".into()),
                    problem: Some(Problem::NotCleaned),
                    reason: Some("The cleanup server took too long".into()),
                },
                TEXT,
            ),
            (
                Recording::Copied {
                    duration_ms: u32::MAX,
                    original: Some("two\nlines, a \"quote\", a colon: and\n---\nfences".into()),
                    problem: Some(Problem::NotPasted),
                    reason: Some("macOS has not allowed pasting".into()),
                },
                "Two lines.\n\n---\nstatus: \"failed\"\n---\nAnd what looks like front matter. 你好",
            ),
            (
                Recording::Copied {
                    duration_ms: 1,
                    original: None,
                    problem: Some(Problem::MicrophoneDisconnected),
                    reason: None,
                },
                TEXT,
            ),
            (
                Recording::Kept {
                    duration_ms: 900,
                    original: None,
                    problem: Problem::NoSpeech,
                    reason: None,
                },
                "",
            ),
            (
                Recording::Kept {
                    duration_ms: 900,
                    original: None,
                    problem: Problem::NoTranscriber,
                    reason: Some("No server is set".into()),
                },
                TEXT,
            ),
            (
                Recording::Failed {
                    duration_ms: 900,
                    original: None,
                    problem: Problem::NotTranscribed,
                    reason: "The server answered 500: the model is overloaded".into(),
                },
                "",
            ),
            (
                Recording::Failed {
                    duration_ms: 900,
                    original: None,
                    problem: Problem::NotCopied,
                    reason: "The clipboard is busy".into(),
                },
                TEXT,
            ),
        ]
    }

    #[test]
    fn every_saved_outcome_round_trips() {
        let (_root, dir) = library();
        for (n, (recording, text)) in every_status().into_iter().enumerate() {
            let id = format!("id-{n}");
            write(&dir, &id, &recording, text).unwrap();
            assert_eq!(read(&dir, &id).unwrap(), Some((recording, text.into())));
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }

    /// A note that is no recording this version writes never fails: it reads
    /// as copied, with what it says of its length and text. An older
    /// Whispering wrote `transcribing` and `cleaning` while it worked, and
    /// `Interrupted` after a quit.
    #[test]
    fn a_note_this_version_did_not_write_reads_as_copied() {
        let front = |front: &str| format!("---\n{front}\n---\nhello\n");
        let hello = |duration_ms| (copied(duration_ms, None), "hello".to_string());
        let mut rows = vec![
            (
                "written before there was a status".to_string(),
                "---\ndurationMs: 1000\n---\nhello\n".to_string(),
                hello(1000),
            ),
            (
                "written before there was a status, with Windows line ends".to_string(),
                "---\r\ndurationMs: 1000\r\noriginal: \"helo\"\r\n---\r\nhello\r\n".to_string(),
                (copied(1000, Some("helo")), "hello".to_string()),
            ),
            (
                "made by hand with no front matter".to_string(),
                "just some text\n".to_string(),
                (copied(0, None), "just some text".to_string()),
            ),
            (
                "empty".to_string(),
                String::new(),
                (copied(0, None), String::new()),
            ),
            (
                "front matter that never closes is all text".to_string(),
                "---\nstatus: \"failed\"\nhello\n".to_string(),
                (
                    copied(0, None),
                    "---\nstatus: \"failed\"\nhello".to_string(),
                ),
            ),
        ];
        for unknown in [
            "status: \"archived\"\ndurationMs: 5",
            "status: \"kept\"\ndurationMs: 5",
            "status: \"pasted\"\ndurationMs: 5\nproblem: \"Haunted\"",
            "status: 7\ndurationMs: 5",
            "a stray line\nstatus: \"failed\"\ndurationMs: 5\ndurationMs: 9\n: \n:",
        ] {
            rows.push((format!("unknown: {unknown}"), front(unknown), hello(5)));
        }
        for length in ["\"long\"", "-5", "1.6", "null", "99999999999", "not json"] {
            let unread = format!("status: \"transcribing\"\ndurationMs: {length}\noriginal: 3");
            rows.push((format!("length {length}"), front(&unread), hello(0)));
        }
        for unfinished in [
            "status: \"transcribing\"\ndurationMs: 900",
            "status: \"cleaning\"\ndurationMs: 900",
            "status: \"kept\"\ndurationMs: 900\nproblem: \"Interrupted\"",
        ] {
            rows.push((
                format!("left unfinished: {unfinished}"),
                front(unfinished),
                hello(900),
            ));
        }
        for (row, note, expected) in rows {
            assert_eq!(parse(&note), expected, "{row}");
        }
    }

    #[test]
    fn markdown_is_imported_once_but_its_original_is_kept_until_deletion() {
        let (root, dir) = library();
        let path = dir.join("a.md");
        let original = "---\ntags: [\"work\"]\nstatus: \"copied\"\ndurationMs: 5\noriginal: \"helo\"\nmood: not json\n---\nhello\n";
        std::fs::write(&path, original).unwrap();
        std::fs::write(dir.join("a.webm"), "audio").unwrap();
        let first = list(&dir, |_| false).unwrap();
        assert_eq!(first[0].note, Some(Step::Ended(copied(5, Some("helo")))));
        assert_eq!(first[0].text, "hello");
        assert!(first[0].audio);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        let db = Connection::open(root.path().join("whispering.sqlite")).unwrap();
        let stamp: Option<String> = db
            .query_row("SELECT recorded_at FROM history WHERE id = 'a'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(stamp, None);

        // Neither late Markdown nor edits to the original change the library.
        write(&dir, "a", &copied(5, None), "new text").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        std::fs::write(&path, "stale").unwrap();
        std::fs::write(dir.join("later.md"), "unrelated").unwrap();
        let notes = list(&dir, |_| false).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].text, "new text");
        assert_eq!(notes[0].note, Some(Step::Ended(copied(5, None))));

        let mut deletions = Deletions::new(&dir);
        assert_eq!(deletions.remove("a"), Ok(true));
        assert!(!path.exists());
        assert!(!dir.join("a.webm").exists());
        std::fs::write(&path, original).unwrap();
        assert!(list(&dir, |_| false).unwrap().is_empty());
        assert_eq!(deletions.remove("a"), Ok(false));
        assert!(path.exists());
    }

    #[test]
    fn failed_import_rolls_back_every_row_and_retries_without_overwriting_sql() {
        let (root, dir) = library();
        for id in ["first", "second", "prior"] {
            std::fs::write(dir.join(format!("{id}.md")), id).unwrap();
        }
        let db = Connection::open(root.path().join(files::LIBRARY)).unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute_batch("INSERT INTO recordings (id, status, transcript) VALUES ('prior','copied','in SQLite');
            CREATE TRIGGER abort_second BEFORE INSERT ON recordings WHEN (SELECT count(*) FROM recordings) = 2
            BEGIN SELECT RAISE(ABORT, 'full'); END;").unwrap();
        assert!(list(&dir, |_| false).is_err());
        assert!(!imported(&db).unwrap());
        assert_eq!(
            db.query_row("SELECT count(*) FROM recordings", [], |r| r
                .get::<_, u32>(0))
                .unwrap(),
            1
        );
        db.execute_batch("DROP TRIGGER abort_second").unwrap();
        let notes = list(&dir, |_| false).unwrap();
        assert_eq!(notes.len(), 3);
        assert_eq!(notes[1].text, "in SQLite");
        assert!(imported(&db).unwrap());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 3);
    }

    #[test]
    fn simultaneous_first_opens_import_once_and_keep_every_workers_write() {
        let (_root, dir) = library();
        std::fs::write(dir.join("legacy.md"), "first").unwrap();
        let ready = std::sync::Barrier::new(4);
        std::thread::scope(|scope| {
            for id in ["a", "b", "c", "d"] {
                let (dir, ready) = (&dir, &ready);
                scope.spawn(move || {
                    ready.wait();
                    write(dir, id, &copied(10, None), id).unwrap();
                });
            }
        });
        let rows = list(&dir, |_| false).unwrap();
        assert_eq!(
            rows.iter().map(|row| row.text.as_str()).collect::<Vec<_>>(),
            ["a", "b", "c", "d", "first"]
        );
    }

    #[test]
    fn failed_legacy_removal_leaves_the_row_and_audio_for_another_attempt() {
        let (_root, dir) = library();
        let source = dir.join("a.md");
        let audio = dir.join("a.webm");
        std::fs::write(&source, "sensitive").unwrap();
        std::fs::write(&audio, "audio").unwrap();
        recover(&dir).unwrap();
        std::fs::remove_file(&source).unwrap();
        std::fs::create_dir(&source).unwrap();
        let mut deletions = Deletions::new(&dir);
        assert!(deletions.remove("a").is_err());
        assert_eq!(list(&dir, |_| false).unwrap()[0].text, "sensitive");
        assert!(audio.exists());
        std::fs::remove_dir(&source).unwrap();
        std::fs::write(&source, "sensitive").unwrap();
        assert_eq!(deletions.remove("a"), Ok(true));
        assert!(!source.exists() && !audio.exists());
        assert!(list(&dir, |_| false).unwrap().is_empty());
    }

    #[test]
    fn a_closed_library_moves_with_its_audio_and_keeps_corrections() {
        let (root, dir) = library();
        let id = "2026-10-30T22-41-05-123Z-k3x9a2f8";
        let audio = format!("{id}.webm");
        std::fs::write(dir.join(&audio), b"original audio").unwrap();
        std::fs::write(dir.join(format!("{id}.md")), "Sara").unwrap();
        recover(&dir).unwrap();
        correct(&dir, id, "Sara", "Sarah").unwrap();

        let (backup, restored) = library();
        let db_path = backup.path().join("whispering.sqlite");
        std::fs::copy(root.path().join("whispering.sqlite"), &db_path).unwrap();
        std::fs::copy(dir.join(&audio), restored.join(&audio)).unwrap();
        drop(root);
        recover(&restored).unwrap();
        let db = Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .unwrap();
        let (text, original, path): (String, String, String) = db
            .query_row(
                "SELECT transcript, original_transcript, audio_path FROM history WHERE id = ?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(text, "Sarah");
        assert_eq!(original, "Sara");
        assert_eq!(
            std::fs::read(backup.path().join(path)).unwrap(),
            b"original audio"
        );
        assert!(list(&restored, |_| false).unwrap()[0].audio);
    }

    #[test]
    fn the_shared_view_and_worker_read_the_same_recording() {
        let (root, dir) = library();
        let id = "2026-10-30T22-41-05-123Z-k3x9a2f8-cli";
        let outcome = Recording::Transcribed {
            duration_ms: 4230,
            original: Some("raw".into()),
            problem: Some(Problem::NotCleaned),
            reason: Some("offline".into()),
        };
        write(&dir, id, &outcome, "words").unwrap();
        let db = Connection::open(root.path().join("whispering.sqlite")).unwrap();
        db.query_row(
            "SELECT * FROM history JOIN recordings USING (id) WHERE id = ?",
            [id],
            |row| {
                assert_eq!(
                    row.get::<_, String>("recorded_at")?,
                    "2026-10-30T22:41:05.123Z"
                );
                assert_eq!(row.get::<_, f64>("seconds")?, 4.2);
                assert_eq!(
                    row.get::<_, String>("audio_path")?,
                    format!("recordings/{id}.webm")
                );
                for (field, expected) in [
                    ("status", "transcribed"),
                    ("problem", "NotCleaned"),
                    ("reason", "offline"),
                    ("transcript", "words"),
                    ("original_transcript", "raw"),
                ] {
                    assert_eq!(row.get::<_, String>(field)?, expected);
                }
                Ok(())
            },
        )
        .unwrap();
        db.execute(
            "UPDATE recordings SET transcript = 'edited' WHERE id = ?",
            [id],
        )
        .unwrap();
        let rows = list(&dir, |_| false).unwrap();
        assert_eq!(rows[0].text, "edited");
        assert_eq!(rows[0].note, Some(Step::Ended(outcome)));
    }

    #[test]
    fn a_stray_file_or_a_missing_note_is_left_out_and_a_damaged_note_is_still_read() {
        let (_root, dir) = library();
        std::fs::write(dir.join("a.b.md"), "stray").unwrap();
        std::fs::write(dir.join("notes copy.md"), "stray").unwrap();
        std::fs::write(
            dir.join("b.md"),
            [b'-', b'-', b'-', b'\n', b'-', b'-', b'-', b'\n', b'o', 0xff],
        )
        .unwrap();
        for id in ["a.b", "notes copy", "../secret", "a"] {
            assert_eq!(read(&dir, id).unwrap(), None);
        }
        let notes = list(&dir, |_| false).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].id, "b");
        assert_eq!(notes[0].text, "o\u{fffd}");
    }

    #[test]
    fn refuses_to_write_an_id_that_is_not_one_plain_name() {
        let (_root, dir) = library();
        let recording = copied(1, None);
        for id in ["../secret", "/etc/passwd", "a/b", "a.md", ".hidden", ""] {
            assert!(write(&dir, id, &recording, "").is_err(), "{id}");
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }

    #[test]
    fn an_update_keeps_the_body_when_asked_and_makes_a_missing_note() {
        let (_root, dir) = library();
        let mut failed = Recording::Failed {
            duration_ms: 5,
            original: None,
            problem: Problem::NotTranscribed,
            reason: "The server answered 500".into(),
        };
        save(&dir, "a", &mut failed, None, Save::First(&mut None)).unwrap();
        assert_eq!(read(&dir, "a").unwrap().unwrap().1, "");
        write(&dir, "b", &copied(5, Some("raw")), "the old text").unwrap();
        save(&dir, "b", &mut failed, None, Save::First(&mut None)).unwrap();
        let saved = read(&dir, "b").unwrap();
        assert!(matches!(&failed, Recording::Failed { original: Some(raw), .. } if raw == "raw"));
        assert_eq!(saved, Some((failed, "the old text".into())));
    }

    #[test]
    fn the_list_is_every_note_and_audio_by_id_oldest_first() {
        let (_root, dir) = library();
        write(&dir, "b", &copied(5, None), "hello").unwrap();
        std::fs::write(dir.join("b.webm"), "audio").unwrap();
        std::fs::write(dir.join("a.webm"), "audio").unwrap();
        let timed = "2026-10-30T22-41-05-123Z-k3x9a2f8";
        write(&dir, timed, &copied(1, None), "").unwrap();
        for stray in ["notes copy.md", "c.md.0.tmp", "d.txt", ".hidden.md"] {
            std::fs::write(dir.join(stray), "stray").unwrap();
        }
        let listed = list(&dir, |_| false).unwrap();
        assert_eq!(
            listed,
            vec![
                Listed {
                    id: timed.into(),
                    at: Some(1_793_400_065_123),
                    note: Some(Step::Ended(copied(1, None))),
                    text: String::new(),
                    audio: false,
                },
                Listed {
                    id: "a".into(),
                    at: None,
                    note: None,
                    text: String::new(),
                    audio: true,
                },
                Listed {
                    id: "b".into(),
                    at: None,
                    note: Some(Step::Ended(copied(5, None))),
                    text: "hello".into(),
                    audio: true,
                },
            ]
        );
        assert_eq!(
            list(&dir.join("missing/recordings"), |_| false).unwrap(),
            vec![]
        );
    }

    #[test]
    fn corrections_preserve_the_first_words_and_reject_stale_or_deleted_targets() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("recordings");
        write(&dir, "a", &copied(1200, None), "first").unwrap();
        correct(&dir, "a", "first", "second").unwrap();
        assert!(correct(&dir, "a", "first", "stale").is_err());
        correct(&dir, "a", "second", "third").unwrap();
        let row = get(&open(&dir).unwrap(), "a").unwrap().unwrap();
        assert_eq!(row.original.as_deref(), Some("first"));
        assert_eq!(row.transcript.as_deref(), Some("third"));
        Deletions::new(&dir).remove("a").unwrap();
        assert!(correct(&dir, "a", "third", "lost").is_err());
    }

    #[test]
    fn deleting_a_recording_removes_its_note_and_audio_whichever_are_there_and_says_if_any_was() {
        let (_root, dir) = library();
        write(&dir, "a", &copied(5, None), "hello").unwrap();
        std::fs::write(dir.join("a.webm"), "audio").unwrap();
        std::fs::write(dir.join("b.webm"), "audio").unwrap();
        let mut deletions = Deletions::new(&dir);
        assert_eq!(deletions.remove("a"), Ok(true));
        assert_eq!(deletions.remove("b"), Ok(true));
        assert_eq!(deletions.remove("never"), Ok(false));
        assert!(deletions.remove("../a").is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }

    /// The same fixture as `feed.test.ts`, so Rust and TypeScript read one
    /// time from one id.
    #[test]
    fn a_recordings_time_is_read_from_its_id() {
        assert_eq!(
            recorded_at("2026-10-30T22-41-05-123Z-k3x9a2f8"),
            Some(1_793_400_065_123)
        );
        assert_eq!(recorded_at("1970-01-01T00-00-00-000Z-x"), Some(0));
        assert_eq!(
            recorded_at("2024-02-29T12-00-00-000Z-x"),
            Some(1_709_208_000_000)
        );
        for id in [
            "sample",
            "2026-10-30T22-41-05-123Z",
            "2026-13-30T22-41-05-123Z-x",
            "2026-10-30 22-41-05-123Z-x",
        ] {
            assert_eq!(recorded_at(id), None, "{id}");
        }
        let at = 1_793_400_065_123;
        let day = 86_400_000;
        assert!(!is_older(
            "2026-10-30T22-41-05-123Z-k3x9a2f8",
            7,
            at + 7 * day
        ));
        assert!(is_older(
            "2026-10-30T22-41-05-123Z-k3x9a2f8",
            7,
            at + 7 * day + 1
        ));
        assert!(!is_older("sample", 1, i64::MAX));
    }
}
