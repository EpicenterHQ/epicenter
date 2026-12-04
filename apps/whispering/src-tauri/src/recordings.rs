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
//! so a key someone added by hand stays.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Runtime};

use crate::files::recordings_dir;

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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct Note {
    pub id: String,
    pub recording: Recording,
    /// The transcribed text; empty when there is none.
    pub text: String,
}

/// The note of each recording of `ids` that has one, in the order asked. One
/// call reads them all: a person can have 15,000 notes.
#[tauri::command]
#[specta::specta]
pub async fn recordings_read<R: Runtime>(
    app: AppHandle<R>,
    ids: Vec<String>,
) -> Result<Vec<Note>, String> {
    let dir = recordings_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || read(&dir, &ids))
        .await
        .map_err(|error| error.to_string())?
}

/// Write the note of the recording `id`: its front matter and its text. A
/// front matter line the note already has under any other key stays.
#[tauri::command]
#[specta::specta]
pub async fn recording_write<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    recording: Recording,
    text: String,
) -> Result<(), String> {
    let dir = recordings_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || write(&dir, &id, &recording, &text))
        .await
        .map_err(|error| error.to_string())?
}

/// Whether `id` names a recording: letters, digits, `-` and `_`, so it is
/// one file name in `recordings/` and nothing outside it.
fn is_id(id: &str) -> bool {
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
/// front matter lines of the note there that are not a recording's own.
pub fn write(dir: &Path, id: &str, recording: &Recording, text: &str) -> Result<(), String> {
    if !is_id(id) {
        return Err(format!("{id:?} is not a recording's id"));
    }
    let failed = |error: std::io::Error| format!("{id}.md could not be written: {error}");
    std::fs::create_dir_all(dir).map_err(failed)?;
    let path = dir.join(format!("{id}.md"));
    let old = match std::fs::read(&path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(failed(error)),
    };
    let added: Vec<&str> = split(&old)
        .0
        .into_iter()
        .filter(|line| key_of(line).is_none_or(|key| !OWN.contains(&key)))
        .collect();
    // Two extensions, so no listing of notes and audio shows it.
    let temporary = dir.join(format!("{id}.md.tmp"));
    std::fs::write(&temporary, render(recording, &added, text)).map_err(failed)?;
    std::fs::rename(&temporary, path).map_err(failed)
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

/// The typed contract of the note commands. The TypeScript in
/// `src/lib/platform/bindings.gen.ts` is generated from this builder;
/// `main.rs` registers the same commands with every other.
#[cfg(test)]
fn specta_builder() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            recordings_read::<tauri::Wry>,
            recording_write::<tauri::Wry>,
        ])
        .error_handling(tauri_specta::ErrorHandlingMode::DataError)
}

#[cfg(test)]
mod tests {
    use super::*;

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

    const BINDINGS: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../src/lib/platform/bindings.gen.ts"
    );

    /// Set `WHISPERING_WRITE_BINDINGS=1` to rewrite the committed bindings.
    #[test]
    fn the_committed_typescript_bindings_match_the_note_commands() {
        let generated =
            std::env::temp_dir().join(format!("whispering-bindings-{}.ts", std::process::id()));
        specta_builder()
            .export(specta_typescript::Typescript::default(), &generated)
            .expect("export the bindings");
        let fresh = std::fs::read_to_string(&generated).unwrap();
        // Specta leaves trailing whitespace in multiline unions. Generation and
        // freshness compare the same normalized text, ending in one newline.
        let fresh = fresh
            .lines()
            .map(str::trim_end)
            .collect::<Vec<_>>()
            .join("\n");
        let fresh = format!("{}\n", fresh.trim_end());
        let _ = std::fs::remove_file(&generated);
        if std::env::var_os("WHISPERING_WRITE_BINDINGS").is_some() {
            std::fs::write(BINDINGS, &fresh).unwrap();
        }
        let committed = std::fs::read_to_string(BINDINGS).unwrap_or_default();
        assert!(
            committed == fresh,
            "apps/whispering/src/lib/platform/bindings.gen.ts is stale; run `WHISPERING_WRITE_BINDINGS=1 cargo test -p whispering bindings`"
        );
    }
}
