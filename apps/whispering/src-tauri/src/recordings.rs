//! A recording's note, `recordings/<id>.md`: what became of the recording as
//! front matter, and the text the person got as the body. This is the one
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
//! Each front matter line is `key: <JSON>`, as `@epicenter/core/markdown`
//! writes one, so no YAML is read. A read never fails on what a note holds:
//! a note with no `status` was written before there was one and reads as
//! `copied`, and a line or value that cannot be read costs that one field
//! its default. A write replaces the whole note, through a temporary file
//! renamed over it, so a crash mid-write leaves the old note whole.

use std::collections::BTreeMap;
use std::path::Path;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Runtime};

use crate::files::recordings_dir;

/// A note's front matter: what became of the recording, by `status`.
///
/// A recording carries at most one `problem`, our fixed name for the first
/// thing that went wrong; `reason` is the cause's own message, from a server
/// or the system. The status says what happened to the text.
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
    /// The audio is kept and nothing was delivered, with nothing broken.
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
    /// Cleanup was asked to run, and the text went out without it.
    NotCleaned,
    /// The cleaned-up text went out, and the note could not be written with it.
    CleanedNotSaved,
    /// The microphone ended the recording on its own.
    MicrophoneEnded,
}

/// What can go wrong with text that was copied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum CopiedProblem {
    /// Paste at the cursor was asked for and did not land.
    NotPasted,
    /// Cleanup was asked to run, and the text went out without it.
    NotCleaned,
    /// The cleaned-up text went out, and the note could not be written with it.
    CleanedNotSaved,
    /// The microphone ended the recording on its own.
    MicrophoneEnded,
}

/// Why a recording is kept with nothing delivered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum KeptProblem {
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
    /// The text the person got; empty when there is none.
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

/// Write the note of the recording `id`, replacing the one there.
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

fn refuse(id: &str) -> String {
    format!("{id:?} is not a recording's id")
}

/// Read the notes of `ids` in `dir`, leaving out a recording with no note. A
/// note that is not UTF-8 is read with its bad bytes replaced, so one
/// damaged note does not hide the rest.
pub fn read(dir: &Path, ids: &[String]) -> Result<Vec<Note>, String> {
    let mut notes = Vec::new();
    for id in ids {
        if !is_id(id) {
            return Err(refuse(id));
        }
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

/// Write `recording` and `text` as the note of `id` in `dir`.
pub fn write(dir: &Path, id: &str, recording: &Recording, text: &str) -> Result<(), String> {
    if !is_id(id) {
        return Err(refuse(id));
    }
    let failed = |error: std::io::Error| format!("{id}.md could not be written: {error}");
    std::fs::create_dir_all(dir).map_err(failed)?;
    // Two extensions, so no listing of notes and audio shows it.
    let temporary = dir.join(format!("{id}.md.tmp"));
    std::fs::write(&temporary, render(recording, text)).map_err(failed)?;
    std::fs::rename(&temporary, dir.join(format!("{id}.md"))).map_err(failed)
}

/// The front matter keys in the order a note lists them.
const ORDER: [&str; 5] = ["status", "durationMs", "original", "problem", "reason"];

/// A note's whole text: each field as `key: <JSON>` on its own line, then
/// the text.
pub fn render(recording: &Recording, text: &str) -> String {
    let Ok(Value::Object(mut fields)) = serde_json::to_value(recording) else {
        unreachable!("a recording is a JSON object");
    };
    let mut note = String::from("---\n");
    // A key `ORDER` does not name is written after those it does.
    let ordered: Vec<_> = ORDER
        .iter()
        .filter_map(|key| fields.remove_entry(*key))
        .collect();
    for (key, value) in ordered.into_iter().chain(fields) {
        note.push_str(&format!("{key}: {value}\n"));
    }
    note.push_str("---\n");
    let text = text.trim();
    if !text.is_empty() {
        note.push_str(text);
        note.push('\n');
    }
    note
}

/// A note's front matter and its text. Nothing a note holds is an error.
pub fn parse(note: &str) -> (Recording, String) {
    let (fields, body) = split(note);
    let string = |key: &str| fields.get(key).and_then(Value::as_str).map(String::from);
    let duration_ms = fields
        .get("durationMs")
        .and_then(Value::as_f64)
        .filter(|ms| ms.is_finite() && *ms >= 0.0)
        // `as` stops at the largest length a note can state.
        .map_or(0, |ms| ms.round() as u32);
    let original = string("original");
    let reason = string("reason");
    let recording = match string("status").as_deref() {
        Some("transcribing") => Recording::Transcribing { duration_ms },
        Some("cleaning") => Recording::Cleaning { duration_ms },
        Some("pasted") => Recording::Pasted {
            duration_ms,
            original,
            problem: named(&fields),
            reason,
        },
        Some("kept") => Recording::Kept {
            duration_ms,
            // Kept for a reason the note does not give.
            problem: named(&fields).unwrap_or(KeptProblem::Interrupted),
            reason,
        },
        Some("failed") => Recording::Failed {
            duration_ms,
            problem: named(&fields).unwrap_or(FailedProblem::NotTranscribed),
            reason: reason.unwrap_or_default(),
        },
        // A note written before there was a status, or with one this version
        // does not know: its text always reached the clipboard.
        _ => Recording::Copied {
            duration_ms,
            original,
            problem: named(&fields),
            reason,
        },
    };
    (recording, body.trim().to_string())
}

/// The note's `problem`, when it is one of `P`'s names.
fn named<P: DeserializeOwned>(fields: &BTreeMap<&str, Value>) -> Option<P> {
    serde_json::from_value(fields.get("problem")?.clone()).ok()
}

/// A note's fields and its body. Front matter opens with a first line of
/// `---` and closes at the next; a file without both is all body. A line
/// between them that is not `key: <JSON>` is skipped, and of a key given
/// twice the first counts.
fn split(note: &str) -> (BTreeMap<&str, Value>, &str) {
    let mut fields = BTreeMap::new();
    let mut lines = note.split_inclusive('\n');
    fn content(line: &str) -> &str {
        let line = line.strip_suffix('\n').unwrap_or(line);
        line.strip_suffix('\r').unwrap_or(line)
    }
    if lines.next().map(content) != Some("---") {
        return (fields, note);
    }
    let mut at = note.find('\n').map_or(note.len(), |end| end + 1);
    for line in lines {
        at += line.len();
        let line = content(line);
        if line == "---" {
            return (fields, &note[at..]);
        }
        let Some((key, value)) = line.split_once(": ") else {
            continue;
        };
        if let Ok(value) = serde_json::from_str(value) {
            fields.entry(key).or_insert(value);
        }
    }
    (BTreeMap::new(), note)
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
                    problem: Some(PastedProblem::CleanedNotSaved),
                    reason: Some("No space left on device (os error 28)".into()),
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
                    problem: Some(CopiedProblem::MicrophoneEnded),
                    reason: Some("deviceDisconnected".into()),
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
            render(&recording, TEXT),
            format!(
                "---\nstatus: \"copied\"\ndurationMs: 4200\noriginal: \"remind me\"\nproblem: \"NotPasted\"\nreason: \"macOS has not allowed pasting\"\n---\n{TEXT}\n"
            )
        );
        assert_eq!(
            render(&Recording::Transcribing { duration_ms: 7 }, ""),
            "---\nstatus: \"transcribing\"\ndurationMs: 7\n---\n"
        );
    }

    #[test]
    fn a_note_written_before_there_was_a_status_reads_as_copied() {
        let copied = |duration_ms, original: Option<&str>| Recording::Copied {
            duration_ms,
            original: original.map(String::from),
            problem: None,
            reason: None,
        };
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
    fn a_value_that_cannot_be_read_costs_only_its_own_field() {
        let read = |front: &str| parse(&format!("---\n{front}\n---\nhello\n")).0;
        // An unknown status still has its other fields.
        assert_eq!(
            read("status: \"archived\"\ndurationMs: 5\nproblem: \"NotPasted\""),
            Recording::Copied {
                duration_ms: 5,
                original: None,
                problem: Some(CopiedProblem::NotPasted),
                reason: None,
            }
        );
        // A length that is no length is zero; a fraction is rounded.
        for bad in ["\"long\"", "-5", "null", "[1]", "not json"] {
            assert_eq!(
                read(&format!("status: \"transcribing\"\ndurationMs: {bad}")),
                Recording::Transcribing { duration_ms: 0 },
                "{bad}"
            );
        }
        assert_eq!(
            read("status: \"cleaning\"\ndurationMs: 1.6"),
            Recording::Cleaning { duration_ms: 2 }
        );
        // A problem that is not one of the status's own is dropped, and the
        // reason and the original stay.
        assert_eq!(
            read("status: \"pasted\"\nproblem: \"NotPasted\"\nreason: \"why\"\noriginal: 3"),
            Recording::Pasted {
                duration_ms: 0,
                original: None,
                problem: None,
                reason: Some("why".into()),
            }
        );
        // A status that needs a problem or a reason gets one.
        assert_eq!(
            read("status: \"kept\"\nproblem: \"Lost\""),
            Recording::Kept {
                duration_ms: 0,
                problem: KeptProblem::Interrupted,
                reason: None,
            }
        );
        assert_eq!(
            read("status: \"failed\"\nreason: 404"),
            Recording::Failed {
                duration_ms: 0,
                problem: FailedProblem::NotTranscribed,
                reason: String::new(),
            }
        );
        // A line that is no field, and a key given twice.
        assert_eq!(
            read("a stray line\nstatus: \"kept\"\nstatus: \"failed\"\nproblem: \"NoSpeech\"\nextra: {\"kept\": true}"),
            Recording::Kept {
                duration_ms: 0,
                problem: KeptProblem::NoSpeech,
                reason: None,
            }
        );
    }

    #[test]
    fn front_matter_that_never_closes_is_all_text() {
        let note = "---\nstatus: \"failed\"\nhello\n";
        assert_eq!(
            parse(note),
            (
                Recording::Copied {
                    duration_ms: 0,
                    original: None,
                    problem: None,
                    reason: None,
                },
                note.trim().to_string()
            )
        );
    }

    #[test]
    fn a_recording_with_no_note_is_left_out_and_a_damaged_note_is_still_read() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("b.md"),
            [b'-', b'-', b'-', b'\n', b'-', b'-', b'-', b'\n', b'o', 0xff],
        )
        .unwrap();
        let notes = read(dir.path(), &["a".to_string(), "b".to_string()]).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].id, "b");
        assert_eq!(notes[0].text, "o\u{fffd}");
    }

    #[test]
    fn refuses_an_id_that_is_not_one_plain_name() {
        let dir = tempfile::tempdir().unwrap();
        let recording = Recording::Transcribing { duration_ms: 1 };
        for id in ["../secret", "/etc/passwd", "a/b", "a.md", ".hidden", ""] {
            assert!(read(dir.path(), &[id.to_string()]).is_err(), "{id}");
            assert!(write(dir.path(), id, &recording, "").is_err(), "{id}");
        }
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
