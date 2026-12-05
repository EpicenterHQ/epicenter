//! A recording's note, `recordings/<id>.md`: what became of the recording as
//! front matter, and the transcribed text as the body. This is the one
//! place a note is read or written, and `Recording` is the one definition of
//! its front matter; TypeScript gets the type from here
//! (`src/lib/platform/bindings.gen.ts`).
//!
//! ```txt
//! ---
//! status: "copied"
//! durationMs: 4200
//! problem: "NotPasted"
//! reason: "macOS has not allowed pasting"
//! ---
//! Remind me to send the invoice before Friday.
//! ```
//!
//! Each front matter line is `key: <JSON>`, as `@epicenter/core` writes one,
//! so no YAML is read. A read never fails on what a note holds: front
//! matter that is a `Recording` reads as it, and any other (a note written
//! before there was a `status`, or one damaged since) reads as `copied`
//! with whatever length and original it states. A write replaces the note
//! through a temporary file renamed over it, so a crash mid-write leaves
//! the old note whole, and keeps every front matter line it does not own,
//! so a key someone added by hand stays. `update` is the write that refuses
//! a note that is gone, so a recording deleted while the worker has it is
//! never brought back. The worker (`worker.rs`) calls all of these under
//! its one lock on the folder.

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::files;

/// A note's front matter: what became of the recording, by `status`.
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
    /// With the model or the server.
    Transcribing { duration_ms: u32 },
    /// With the cleanup model; the body is the text before cleanup.
    Cleaning { duration_ms: u32 },
    /// The text was pasted where the person was typing.
    Pasted {
        duration_ms: u32,
        /// The server's own words, when the text is no longer those.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<PastedProblem>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// The text reached the clipboard.
    Copied {
        duration_ms: u32,
        /// The server's own words, when the text is no longer those.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<CopiedProblem>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// The audio is kept and there was nothing to deliver, with no step broken.
    Kept {
        duration_ms: u32,
        problem: KeptProblem,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// A step failed, and the text did not reach the person.
    Failed {
        duration_ms: u32,
        problem: FailedProblem,
        reason: String,
    },
}

impl Recording {
    /// How long the audio plays.
    pub fn duration_ms(&self) -> u32 {
        match self {
            Self::Transcribing { duration_ms }
            | Self::Cleaning { duration_ms }
            | Self::Pasted { duration_ms, .. }
            | Self::Copied { duration_ms, .. }
            | Self::Kept { duration_ms, .. }
            | Self::Failed { duration_ms, .. } => *duration_ms,
        }
    }

    /// Whether the note says the recording is being worked on.
    pub fn is_busy(&self) -> bool {
        matches!(self, Self::Transcribing { .. } | Self::Cleaning { .. })
    }
}

/// What can go wrong with text that was pasted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum PastedProblem {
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
}

/// What can go wrong with text that was copied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum CopiedProblem {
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
}

/// Why a recording is kept with nothing delivered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum KeptProblem {
    /// The microphone went away while recording.
    MicrophoneDisconnected,
    /// The system withdrew microphone access while recording.
    MicrophoneAccessOff,
    /// The microphone's stream failed while recording.
    MicrophoneStopped,
    /// The audio could not be written to its end.
    DiskFull,
    /// The recording held no speech.
    NoSpeech,
    /// Neither a model on this computer nor a server is set up.
    NoTranscriber,
    /// Whispering stopped before the recording was finished; the body holds
    /// whatever text there was.
    Interrupted,
}

/// The step that failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum FailedProblem {
    /// The model or the server answered an error.
    NotTranscribed,
    /// The server refused the API key.
    NoKey,
    /// The chosen model is not on this computer.
    NoModel,
    /// The clipboard refused the text, which the body holds.
    NotCopied,
}

/// A note as read: the recording's id, its front matter and its body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    pub id: String,
    pub recording: Recording,
    /// The transcribed text; empty when there is none.
    pub text: String,
}

/// Whether `id` names a recording: letters, digits, `-` and `_`, so it is
/// one file name in `recordings/` and nothing outside it.
pub fn is_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// Read the notes of `ids` in `dir`, leaving out a recording with no note
/// and a name that is no recording's id, so one stray file does not hide
/// the rest. A note that is not UTF-8 is read with its bad bytes replaced.
pub fn read(dir: &Path, ids: &[String]) -> Result<Vec<Note>, String> {
    let mut notes = Vec::new();
    for id in ids.iter().filter(|id| is_id(id)) {
        match std::fs::read(dir.join(format!("{id}.md"))) {
            Ok(bytes) => {
                let (recording, text) = parse(&String::from_utf8_lossy(&bytes));
                notes.push(Note {
                    id: id.clone(),
                    recording,
                    text,
                });
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("{id}.md could not be read: {error}")),
        }
    }
    Ok(notes)
}

/// Write `recording` and `text` as the note of `id` in `dir`, keeping the
/// front matter lines of the note there that are not a recording's own. A
/// note that is not there is made.
pub fn write(dir: &Path, id: &str, recording: &Recording, text: &str) -> Result<(), String> {
    rewrite(dir, id, recording, Some(text), true).map_err(|refused| match refused {
        NotUpdated::Gone => unreachable!("a write makes a missing note"),
        NotUpdated::Failed(message) => message,
    })
}

/// Why `update` wrote nothing.
#[derive(Debug, PartialEq)]
pub enum NotUpdated {
    /// The note is not there: the recording was deleted, and stays deleted.
    Gone,
    /// The note could not be read or written; the message says why.
    Failed(String),
}

/// Write `recording` over the front matter of the note of `id` in `dir`,
/// with `text` as its body, or the body it has when `text` is None. Unlike
/// `write`, it refuses a note that is not there, so a recording deleted
/// while it is worked on is never brought back.
pub fn update(
    dir: &Path,
    id: &str,
    recording: &Recording,
    text: Option<&str>,
) -> Result<(), NotUpdated> {
    rewrite(dir, id, recording, text, false)
}

/// The one way a note is written: `recording` as its front matter, the
/// lines it holds under any other key after it, and `text` or the body it
/// has. A missing note is made only when `create` says so.
fn rewrite(
    dir: &Path,
    id: &str,
    recording: &Recording,
    text: Option<&str>,
    create: bool,
) -> Result<(), NotUpdated> {
    if !is_id(id) {
        return Err(NotUpdated::Failed(format!(
            "{id:?} is not a recording's id"
        )));
    }
    let failed = |error: std::io::Error| {
        NotUpdated::Failed(format!("{id}.md could not be written: {error}"))
    };
    let path = dir.join(format!("{id}.md"));
    let old = match std::fs::read(&path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && create => String::new(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(NotUpdated::Gone),
        Err(error) => return Err(failed(error)),
    };
    let (front, body) = split(&old);
    let added: Vec<&str> = front
        .into_iter()
        .filter(|line| key_of(line).is_none_or(|key| !OWN.contains(&key)))
        .collect();
    let text = text.unwrap_or(body);
    std::fs::create_dir_all(dir).map_err(failed)?;
    // The temporary `<id>.md.tmp` has two extensions, so no listing of
    // notes and audio shows it.
    files::replace(&path, render(recording, &added, text).as_bytes()).map_err(failed)
}

/// Delete the recording `id` in `dir`: its audio, then its note, so a
/// delete that fails part way never leaves audio with no note, which a
/// later write would give a note again. A file that is already gone is no
/// error.
pub fn remove(dir: &Path, id: &str) -> Result<(), String> {
    if !is_id(id) {
        return Err(format!("{id:?} is not a recording's id"));
    }
    for name in [format!("{id}.webm"), format!("{id}.md")] {
        match std::fs::remove_file(dir.join(&name)) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("{name} could not be deleted: {error}")),
        }
    }
    Ok(())
}

/// A recording as its files hold it, for the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Listed {
    pub id: String,
    /// Its note's front matter; null for audio whose note was never written.
    pub note: Option<Recording>,
    /// The transcribed text: the note's body, empty when there is none.
    pub text: String,
    /// Whether its audio, `<id>.webm`, is there.
    pub audio: bool,
    /// Whether the worker has it now, queued or under way. A recording
    /// transcribed again says so here alone: its note is left as it was
    /// until there is new text.
    pub busy: bool,
}

/// The id of every recording in `dir`, oldest first (an id starts with its
/// time), with whether it has a note and whether it has audio. Nothing is
/// read but the folder's names; a file whose name is no recording's note or
/// audio is left out.
pub fn ids(dir: &Path) -> Result<BTreeMap<String, (bool, bool)>, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(error) => return Err(format!("The recordings could not be listed: {error}")),
    };
    let mut found = BTreeMap::<String, (bool, bool)>::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some((id, extension)) = name.to_str().and_then(|name| name.rsplit_once('.')) else {
            continue;
        };
        let (note, audio) = match extension {
            "md" => (true, false),
            "webm" => (false, true),
            _ => continue,
        };
        if !is_id(id) {
            continue;
        }
        let both = found.entry(id.to_string()).or_default();
        both.0 |= note;
        both.1 |= audio;
    }
    Ok(found)
}

/// Every recording in `dir`, oldest first, with its note read.
pub fn list(dir: &Path) -> Result<Vec<Listed>, String> {
    let found = ids(dir)?;
    let with_notes: Vec<String> = found
        .iter()
        .filter(|(_, (note, _))| *note)
        .map(|(id, _)| id.clone())
        .collect();
    let mut notes: BTreeMap<String, Note> = read(dir, &with_notes)?
        .into_iter()
        .map(|note| (note.id.clone(), note))
        .collect();
    Ok(found
        .into_iter()
        .map(|(id, (_, audio))| {
            let note = notes.remove(&id);
            Listed {
                note: note.as_ref().map(|note| note.recording.clone()),
                text: note.map(|note| note.text).unwrap_or_default(),
                id,
                audio,
                busy: false,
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
/// two made in one millisecond differ. It is the shape `timeId` in
/// `@epicenter/core/time` writes, which `recorded_at` and the page's
/// `feed.ts` read the time back out of.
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

/// The front matter keys a recording owns, in the order a note lists them.
const OWN: [&str; 5] = ["status", "durationMs", "original", "problem", "reason"];

/// A note's whole text: each field as `key: <JSON>` on its own line, then
/// the lines someone `added`, as they were, then the text.
pub fn render(recording: &Recording, added: &[&str], text: &str) -> String {
    let Ok(Value::Object(fields)) = serde_json::to_value(recording) else {
        unreachable!("a recording is a JSON object");
    };
    debug_assert!(fields.keys().all(|key| OWN.contains(&key.as_str())));
    let mut note = String::from("---\n");
    for key in OWN {
        if let Some(value) = fields.get(key) {
            note.push_str(&format!("{key}: {value}\n"));
        }
    }
    for line in added {
        note.push_str(line);
        note.push('\n');
    }
    note.push_str("---\n");
    let text = text.trim();
    if !text.is_empty() {
        note.push_str(text);
        note.push('\n');
    }
    note
}

/// A note's front matter and its text. Nothing a note holds is an error:
/// front matter that is no `Recording` reads as the note from before there
/// was a status that it most likely is, whose text reached the clipboard.
pub fn parse(note: &str) -> (Recording, String) {
    let (lines, body) = split(note);
    let mut fields = Map::new();
    for line in lines {
        let json = line.split_once(": ").map(|(_, json)| json);
        if let (Some(key), Some(Ok(value))) = (key_of(line), json.map(serde_json::from_str)) {
            // Of a key given twice, the first counts.
            fields.entry(key).or_insert(value);
        }
    }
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
        // 2026-10-30T22:41:05.123Z, the example `@epicenter/core/time` gives.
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
            (Recording::Transcribing { duration_ms: 4200 }, ""),
            (Recording::Cleaning { duration_ms: 4200 }, TEXT),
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
                    problem: Some(PastedProblem::NotCleaned),
                    reason: Some("The cleanup server took too long".into()),
                },
                TEXT,
            ),
            (
                Recording::Copied {
                    duration_ms: u32::MAX,
                    original: Some("two\nlines, a \"quote\", a colon: and\n---\nfences".into()),
                    problem: Some(CopiedProblem::NotPasted),
                    reason: Some("macOS has not allowed pasting".into()),
                },
                "Two lines.\n\n---\nstatus: \"failed\"\n---\nAnd what looks like front matter. 你好",
            ),
            (
                Recording::Copied {
                    duration_ms: 1,
                    original: None,
                    problem: Some(CopiedProblem::MicrophoneDisconnected),
                    reason: None,
                },
                TEXT,
            ),
            (
                Recording::Kept {
                    duration_ms: 900,
                    problem: KeptProblem::NoSpeech,
                    reason: None,
                },
                "",
            ),
            (
                Recording::Kept {
                    duration_ms: 900,
                    problem: KeptProblem::Interrupted,
                    reason: None,
                },
                TEXT,
            ),
            (
                Recording::Failed {
                    duration_ms: 900,
                    problem: FailedProblem::NotTranscribed,
                    reason: "The server answered 500: the model is overloaded".into(),
                },
                "",
            ),
            (
                Recording::Failed {
                    duration_ms: 900,
                    problem: FailedProblem::NotCopied,
                    reason: "The clipboard is busy".into(),
                },
                TEXT,
            ),
        ]
    }

    #[test]
    fn a_note_of_every_status_reads_back_as_it_was_written() {
        let dir = tempfile::tempdir().unwrap();
        let written = every_status();
        let ids: Vec<String> = (0..written.len()).map(|n| format!("id-{n}")).collect();
        for (id, (recording, text)) in ids.iter().zip(&written) {
            write(dir.path(), id, recording, text).unwrap();
        }
        let notes = read(dir.path(), &ids).unwrap();
        assert_eq!(notes.len(), written.len());
        for (note, (recording, text)) in notes.iter().zip(&written) {
            assert_eq!(&note.recording, recording);
            assert_eq!(&note.text, text);
        }
        // No temporary file is left beside the notes.
        assert_eq!(
            std::fs::read_dir(dir.path()).unwrap().count(),
            written.len()
        );
    }

    #[test]
    fn a_note_is_one_json_value_per_line_then_the_text() {
        let recording = Recording::Copied {
            duration_ms: 4200,
            original: Some("remind me".into()),
            problem: Some(CopiedProblem::NotPasted),
            reason: Some("macOS has not allowed pasting".into()),
        };
        assert_eq!(
            render(&recording, &[], TEXT),
            format!(
                "---\nstatus: \"copied\"\ndurationMs: 4200\noriginal: \"remind me\"\nproblem: \"NotPasted\"\nreason: \"macOS has not allowed pasting\"\n---\n{TEXT}\n"
            )
        );
        assert_eq!(
            render(&Recording::Transcribing { duration_ms: 7 }, &[], ""),
            "---\nstatus: \"transcribing\"\ndurationMs: 7\n---\n"
        );
    }

    #[test]
    fn a_note_written_before_there_was_a_status_reads_as_copied() {
        assert_eq!(
            parse("---\ndurationMs: 1000\n---\nhello\n"),
            (copied(1000, None), "hello".into())
        );
        assert_eq!(
            parse("---\r\ndurationMs: 1000\r\noriginal: \"helo\"\r\n---\r\nhello\r\n"),
            (copied(1000, Some("helo")), "hello".into())
        );
        // A note someone made by hand, with no front matter at all.
        assert_eq!(
            parse("just some text\n"),
            (copied(0, None), "just some text".into())
        );
        assert_eq!(parse(""), (copied(0, None), String::new()));
    }

    #[test]
    fn front_matter_that_is_no_recording_never_fails_and_reads_as_copied() {
        let read = |front: &str| parse(&format!("---\n{front}\n---\nhello\n"));
        for front in [
            "status: \"archived\"\ndurationMs: 5",
            "status: \"kept\"\ndurationMs: 5",
            "status: \"pasted\"\ndurationMs: 5\nproblem: \"NotPasted\"",
            "status: 7\ndurationMs: 5",
            "a stray line\nstatus: \"failed\"\ndurationMs: 5\ndurationMs: 9\n: \n:",
        ] {
            assert_eq!(read(front), (copied(5, None), "hello".into()), "{front}");
        }
        for length in ["\"long\"", "-5", "1.6", "null", "99999999999", "not json"] {
            let front = format!("status: \"transcribing\"\ndurationMs: {length}\noriginal: 3");
            assert_eq!(read(&front).0, copied(0, None), "{length}");
        }
        // Front matter that never closes is all text.
        let open = "---\nstatus: \"failed\"\nhello\n";
        assert_eq!(parse(open), (copied(0, None), open.trim().to_string()));
    }

    #[test]
    fn a_line_someone_added_survives_an_edit_and_a_new_transcript() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        std::fs::write(
            &path,
            "---\ntags: [\"work\"]\nstatus: \"copied\"\ndurationMs: 5\noriginal: \"helo\"\nmood: not json\n---\nhello\n",
        )
        .unwrap();
        let before = read(dir.path(), &["a".to_string()]).unwrap().remove(0);
        assert_eq!(before.recording, copied(5, Some("helo")));

        // An edit writes the same recording with new text.
        write(dir.path(), "a", &before.recording, "hello there").unwrap();
        // A new transcript writes a new recording, with no original.
        let pasted = Recording::Pasted {
            duration_ms: 5,
            original: None,
            problem: None,
            reason: None,
        };
        write(dir.path(), "a", &pasted, "hello again").unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "---\nstatus: \"pasted\"\ndurationMs: 5\ntags: [\"work\"]\nmood: not json\n---\nhello again\n"
        );
    }

    #[test]
    fn a_stray_file_or_a_missing_note_is_left_out_and_a_damaged_note_is_still_read() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.b.md"), "stray").unwrap();
        std::fs::write(dir.path().join("notes copy.md"), "stray").unwrap();
        std::fs::write(
            dir.path().join("b.md"),
            [b'-', b'-', b'-', b'\n', b'-', b'-', b'-', b'\n', b'o', 0xff],
        )
        .unwrap();
        let ids = ["a.b", "notes copy", "../secret", "a", "b"].map(String::from);
        let notes = read(dir.path(), &ids).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].id, "b");
        assert_eq!(notes[0].text, "o\u{fffd}");
    }

    #[test]
    fn refuses_to_write_an_id_that_is_not_one_plain_name() {
        let dir = tempfile::tempdir().unwrap();
        let recording = Recording::Transcribing { duration_ms: 1 };
        for id in ["../secret", "/etc/passwd", "a/b", "a.md", ".hidden", ""] {
            assert!(write(dir.path(), id, &recording, "").is_err(), "{id}");
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn an_update_refuses_a_note_that_was_deleted_and_keeps_the_body_when_asked() {
        let dir = tempfile::tempdir().unwrap();
        let transcribing = Recording::Transcribing { duration_ms: 5 };
        assert_eq!(
            update(dir.path(), "a", &transcribing, Some("text")),
            Err(NotUpdated::Gone)
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);

        write(dir.path(), "a", &copied(5, None), "the old text").unwrap();
        update(dir.path(), "a", &transcribing, None).unwrap();
        let note = read(dir.path(), &["a".to_string()]).unwrap().remove(0);
        assert_eq!(
            (note.recording, note.text.as_str()),
            (transcribing, "the old text")
        );
    }

    #[test]
    fn the_list_is_every_note_and_audio_by_id_oldest_first() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "b", &copied(5, None), "hello").unwrap();
        std::fs::write(dir.path().join("b.webm"), "audio").unwrap();
        std::fs::write(dir.path().join("a.webm"), "audio").unwrap();
        write(dir.path(), "c", &copied(1, None), "").unwrap();
        for stray in ["notes copy.md", "c.md.tmp", "d.txt", ".hidden.md"] {
            std::fs::write(dir.path().join(stray), "stray").unwrap();
        }
        let listed = list(dir.path()).unwrap();
        assert_eq!(
            listed,
            vec![
                Listed {
                    id: "a".into(),
                    note: None,
                    text: String::new(),
                    audio: true,
                    busy: false,
                },
                Listed {
                    id: "b".into(),
                    note: Some(copied(5, None)),
                    text: "hello".into(),
                    audio: true,
                    busy: false,
                },
                Listed {
                    id: "c".into(),
                    note: Some(copied(1, None)),
                    text: String::new(),
                    audio: false,
                    busy: false,
                },
            ]
        );
        assert_eq!(list(&dir.path().join("missing")).unwrap(), vec![]);
    }

    #[test]
    fn deleting_a_recording_removes_its_note_and_audio_whichever_are_there() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a", &copied(5, None), "hello").unwrap();
        std::fs::write(dir.path().join("a.webm"), "audio").unwrap();
        std::fs::write(dir.path().join("b.webm"), "audio").unwrap();
        remove(dir.path(), "a").unwrap();
        remove(dir.path(), "b").unwrap();
        remove(dir.path(), "never").unwrap();
        assert!(remove(dir.path(), "../a").is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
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
