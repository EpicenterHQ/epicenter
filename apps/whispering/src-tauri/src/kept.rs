//! Whispering never runs the home's code. It writes the Markdown that the
//! bundled epicenter.ts declares, even on a computer without Bun or Core.
use crate::{files, recordings, worker};
use rusqlite::Connection;
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Runtime};
use tempfile::NamedTempFile;

pub mod delivery;

const COLLECTION: &str = "data/dictations";

fn create(path: &Path, text: &str) -> io::Result<()> {
    let mut temp = NamedTempFile::new_in(path.parent().unwrap())?;
    temp.write_all(text.as_bytes())?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(path)?;
    Ok(())
}

pub fn init(data: &Path) -> Result<PathBuf, String> {
    let home = data.join("Kept");
    for dir in [
        &home,
        &home.join("data"),
        &home.join(COLLECTION),
        &home.join(".epicenter"),
    ] {
        if let Err(e) = fs::create_dir(dir) {
            if e.kind() != io::ErrorKind::AlreadyExists
                || !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir())
            {
                return Err(format!(
                    "Cannot open {} as a local folder: {e}",
                    dir.display()
                ));
            }
        }
    }
    let ignore = home.join(".epicenter/.gitignore");
    if !ignore.exists() {
        if let Err(e) = create(&ignore, "*\n") {
            if e.kind() != io::ErrorKind::AlreadyExists {
                return Err(e.to_string());
            }
        }
    }
    let entry = home.join("epicenter.ts");
    let template = include_str!("../../collection/epicenter.ts");
    // Only the exact, unmodified first template can be upgraded automatically.
    match fs::symlink_metadata(&entry) {
        Ok(m) if m.is_file() => {
            let previous = include_bytes!("kept-v1.txt");
            if m.len() == previous.len() as u64
                && fs::read(&entry).map_err(|e| e.to_string())? == previous
            {
                files::replace(&entry, template.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
        Ok(_) => return Err("Expected a regular epicenter.ts in Kept.".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if let Err(e) = create(&entry, template) {
                if e.kind() != io::ErrorKind::AlreadyExists {
                    return Err(e.to_string());
                }
            }
        }
        Err(e) => return Err(e.to_string()),
    }
    Ok(home)
}

/// The Bun handle takes the same SQLite write lock before checking a body.
/// Closing the connection releases the lock, including on process exit.
fn writer(home: &Path) -> Result<Connection, String> {
    let path = home.join(".epicenter/dictations.sqlite");
    if fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file()) {
        return Err("Expected a regular local dictations database.".into());
    }
    let db = Connection::open(path).map_err(|e| e.to_string())?;
    db.execute_batch("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS retired(id TEXT PRIMARY KEY COLLATE NOCASE); BEGIN IMMEDIATE;").map_err(|e|e.to_string())?;
    Ok(db)
}

fn retired(db: &Connection, id: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM retired WHERE id=?)",
        [id],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Core's Markdown fences and field grammar. A broken header must never be
/// mistaken for words the person dictated. Keep the original bytes on edit.
fn parse(note: &str) -> Result<(&str, Option<(String, i64)>), String> {
    let invalid =
        || "This dictation has invalid Markdown fields. Repair the file before editing.".to_owned();
    let text = note.strip_prefix('\u{feff}').unwrap_or(note);
    let mut lines = text.split_inclusive('\n');
    let Some(open @ ("---\n" | "---\r\n")) = lines.next() else {
        return Ok((text, None));
    };
    let mut keys = std::collections::HashSet::new();
    let mut offset = open.len();
    let mut recorded_at = None;
    for line in lines {
        offset += line.len();
        let raw = line
            .strip_suffix("\r\n")
            .or_else(|| line.strip_suffix('\n'))
            .unwrap_or(line);
        if raw == "---" {
            return Ok((&text[offset..], recorded_at));
        }
        let (key, value) = raw.split_once(':').ok_or_else(invalid)?;
        if !key.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
            || !key
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
            || !keys.insert(key)
            || !(value.is_empty() || value.starts_with(' '))
        {
            return Err(invalid());
        }
        if key == "recordedAt" {
            let at: String = serde_json::from_str(value).map_err(|_| invalid())?;
            let instant = chrono::DateTime::parse_from_rfc3339(&at).map_err(|_| invalid())?;
            if !matches!(at.as_bytes().get(10), Some(b'T' | b't'))
                || (instant.timestamp_subsec_nanos() >= 1_000_000_000
                    && instant.timestamp().rem_euclid(86400) != 86399)
            {
                return Err(invalid());
            }
            recorded_at = Some((at, instant.timestamp_millis()));
        }
    }
    Err(invalid())
}

#[derive(Debug, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Dictation {
    id: String,
    /// When the text was kept, from its id.
    at: Option<i64>,
    /// The original recording time, if present in the Markdown.
    recorded_at: Option<i64>,
    body: String,
    version: String,
    delivery: Option<delivery::Delivery>,
}

fn keep(data: &Path, body: &str, recorded_at: Option<&str>) -> Result<String, String> {
    if body.trim().is_empty() {
        return Err("Choose some text to save.".into());
    }
    let id = recordings::time_id(worker::now_ms());
    let home = init(data)?;
    let db = writer(&home)?;
    if retired(&db, &id)? {
        return Err("This dictation was deleted.".into());
    }
    let path = home.join(COLLECTION).join(format!("{id}.md"));
    let field = recorded_at.map_or_else(String::new, |at| {
        format!("recordedAt: {}\n", serde_json::json!(at))
    });
    let text = format!("---\n{field}---\n{body}");
    parse(&text)?;
    create(&path, &text).map_err(|e| e.to_string())?;
    Ok(id)
}

fn list(data: &Path) -> Result<Vec<Dictation>, String> {
    let home = init(data)?;
    let dir = home.join(COLLECTION);
    let db = writer(&home)?;
    let deliveries = delivery::list(&db);
    let mut items = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let Some(id) = name.to_str().and_then(|name| name.strip_suffix(".md")) else {
            continue;
        };
        if !valid_id(id)
            || retired(&db, id)?
            || !entry.file_type().map_err(|e| e.to_string())?.is_file()
        {
            continue;
        }
        match fs::read_to_string(entry.path()) {
            Ok(note) => match parse(&note) {
                Ok((body, recorded_at)) => {
                    let version =
                        delivery::digest(body, recorded_at.as_ref().map(|(text, _)| text.as_str()));
                    items.push(Dictation {
                        delivery: match &deliveries {
                            Ok(rows) => rows.get(id).cloned(),
                            Err(_) => Some(delivery::Delivery::Unavailable),
                        },
                        version,
                        recorded_at: recorded_at.map(|(_, ms)| ms),
                        id: id.into(),
                        at: recordings::recorded_at(id),
                        body: body.into(),
                    })
                }
                Err(e) => log::warn!("Could not read dictation {id}: {e}"),
            },
            Err(error) => log::warn!("Could not read dictation {id}: {error}"),
        }
    }
    // Other apps can create IDs without a timestamp. Group them together
    // after dated passages so History has only one unknown-date heading.
    items.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| b.id.cmp(&a.id)));
    Ok(items)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && !id.contains(['/', '\\', ':', '\0'])
}

/// The editor holds the body it opened. Re-read before saving so a change
/// made in Epicenter while it was open survives, including new fields.
fn change(data: &Path, id: &str, expected: &str, body: Option<&str>) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid dictation name.".into());
    }
    let home = init(data)?;
    let db = writer(&home)?;
    if retired(&db, id)? {
        return Err("This dictation was deleted.".into());
    }
    let path = home.join(COLLECTION).join(format!("{id}.md"));
    if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
        return Err("This dictation is no longer here.".into());
    }
    let note = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let (current, _) = parse(&note)?;
    if current != expected {
        return Err("The text changed elsewhere. Reopen it to see the latest version.".into());
    }
    let Some(body) = body else {
        // Commit the marker first. A crash can leave a file to recover by
        // hand, but no retry can create this id a second time.
        delivery::cancel(&db, id, None)?;
        db.execute("INSERT INTO retired(id) VALUES (?)", [id])
            .map_err(|e| e.to_string())?;
        db.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        return fs::remove_file(path)
            .map_err(|e| format!("Deleted, but the old file needs manual removal: {e}"));
    };
    if body.trim().is_empty() {
        return Err("Enter some text or delete this saved text.".into());
    }
    let header = &note[..note.len() - current.len()];
    let header = if header == "\u{feff}" {
        "\u{feff}---\n---\n"
    } else if header.is_empty() {
        "---\n---\n"
    } else {
        header
    };
    let newline = if header.ends_with('\n') { "" } else { "\n" };
    files::replace(&path, format!("{header}{newline}{body}").as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn dictations_list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<Dictation>, String> {
    files::in_data(app, list).await
}

#[tauri::command]
#[specta::specta]
pub async fn dictation_keep<R: Runtime>(
    app: AppHandle<R>,
    body: String,
    recorded_at: Option<String>,
) -> Result<String, String> {
    files::in_data(app, move |data| keep(data, &body, recorded_at.as_deref())).await
}

#[tauri::command]
#[specta::specta]
pub async fn dictation_change<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    expected: String,
    body: Option<String>,
) -> Result<(), String> {
    files::in_data(app, move |data| {
        change(data, &id, &expected, body.as_deref())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn dictations_reveal<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let home = files::in_data(app.clone(), init).await?;
    app.opener()
        .open_path(home.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn saved_copy_has_its_own_id_and_preserves_the_recording_time_on_edit() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let id = keep(dir, "Before", Some("2024-01-01T01:00:00+01:00")).unwrap();
        change(dir, &id, "Before", Some("After")).unwrap();
        let saved = list(dir).unwrap().pop().unwrap();
        assert_eq!(saved.id, id);
        assert_eq!(saved.recorded_at, Some(1704067200000));
        assert_eq!(saved.body, "After");
    }

    #[test]
    fn retention_clears_the_source_and_leaves_the_saved_passage() {
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let recordings = data.join(files::RECORDINGS);
        fs::create_dir(&recordings).unwrap();
        fs::create_dir(data.join(files::WORKING)).unwrap();
        let id = recordings::time_id(1704067200000);
        let audio = recordings.join(format!("{id}.webm"));
        let note = recordings.join(format!("{id}.md"));
        fs::write(&audio, b"audio").unwrap();
        fs::write(
            &note,
            "---\nstatus: \"copied\"\ndurationMs: 1200\n---\nTake just this part.",
        )
        .unwrap();
        let kept = keep(data, "just this part", Some("2024-01-01T00:00:00Z")).unwrap();
        let folder = worker::Folder::new(data, Box::new(|_| {}));
        assert_eq!(folder.delete_older(7, 1704931200000).unwrap(), [id]);
        assert!(!audio.exists() && !note.exists());
        let saved = list(data).unwrap().pop().unwrap();
        assert_eq!(saved.id, kept);
        assert_eq!(saved.body, "just this part");
        assert!(saved.delivery.is_none());
    }

    #[test]
    fn reads_the_same_bodies_as_core() {
        let cases: Vec<(String, Option<String>)> =
            serde_json::from_str(include_str!("../../collection/cases.json")).unwrap();
        for (note, expected) in cases {
            assert_eq!(
                parse(&note).ok().map(|(body, _)| body),
                expected.as_deref(),
                "{note:?}"
            );
        }
    }

    #[test]
    fn simultaneous_native_edits_have_one_winner() {
        let tmp = tempdir().unwrap();
        keep(tmp.path(), "June", None).unwrap();
        let id = list(tmp.path()).unwrap().pop().unwrap().id;
        std::thread::scope(|scope| {
            let first = scope.spawn(|| change(tmp.path(), &id, "June", Some("July")));
            let second = scope.spawn(|| change(tmp.path(), &id, "June", Some("August")));
            assert_ne!(
                first.join().unwrap().is_ok(),
                second.join().unwrap().is_ok()
            );
        });
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_history_cannot_be_used_as_the_collection() {
        let tmp = tempdir().unwrap();
        let home = init(tmp.path()).unwrap();
        let dir = home.join(COLLECTION);
        fs::remove_dir(&dir).unwrap();
        let history = tmp.path().join("recordings");
        fs::create_dir(&history).unwrap();
        std::os::unix::fs::symlink(history, &dir).unwrap();
        assert!(list(tmp.path()).is_err());
        assert!(keep(tmp.path(), "no", None).is_err());
    }

    #[test]
    fn empty_on_first_launch_and_the_owners_definition_survives() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let history = dir.join("recordings");
        fs::create_dir(&history).unwrap();
        fs::write(history.join("private.md"), "private").unwrap();
        let home = init(dir).unwrap();
        assert!(home.join(COLLECTION).is_dir());
        let entry = home.join("epicenter.ts");
        assert!(entry.is_file());
        fs::write(&entry, include_bytes!("kept-v1.txt")).unwrap();
        init(dir).unwrap();
        assert_eq!(
            fs::read_to_string(&entry).unwrap(),
            include_str!("../../collection/epicenter.ts")
        );
        fs::write(&entry, "// customized").unwrap();
        assert!(list(dir).unwrap().is_empty());
        assert_eq!(fs::read_to_string(entry).unwrap(), "// customized");
        assert!(keep(dir, "  ", None).is_err());
        let passage = "  ---\nA sentence.\n";
        keep(dir, passage, None).unwrap();
        keep(dir, passage, None).unwrap();
        fs::remove_dir_all(history).unwrap();
        let items = list(dir).unwrap();
        assert_eq!(items.len(), 2);
        assert_ne!(items[0].id, items[1].id);
        for item in items {
            assert_eq!(item.body, passage);
            assert_eq!(item.recorded_at, None);
            let path = home.join(COLLECTION).join(format!("{}.md", item.id));
            assert_eq!(
                fs::read_to_string(&path).unwrap(),
                format!("---\n---\n{passage}")
            );
            assert!(create(&path, "overwrite").is_err());
            change(dir, &item.id, passage, None).unwrap();
        }
        assert!(list(dir).unwrap().is_empty());
    }

    #[test]
    fn edits_preserve_fields_and_refuse_stale_text_or_paths() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let path = init(dir).unwrap().join(COLLECTION).join("a note.md");
        let header = "---\r\nextra: true\r\n---\r\n";
        fs::write(&path, format!("{header}Before")).unwrap();
        let item = list(dir).unwrap().pop().unwrap();
        change(dir, &item.id, &item.body, Some("---\nAfter")).unwrap();
        assert!(change(dir, &item.id, &item.body, Some("Stale")).is_err());
        assert!(change(dir, &item.id, &item.body, None).is_err());
        assert!(change(dir, "../dictations/a note", "---\nAfter", None).is_err());
        assert_eq!(
            fs::read_to_string(path).unwrap(),
            format!("{header}---\nAfter")
        );
    }

    #[cfg(unix)]
    #[test]
    #[ignore = "requires Bun and a built @epicenter/core"]
    fn core_and_whispering_edit_the_same_file() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let home = init(dir).unwrap();
        let modules = home.join("node_modules/@epicenter");
        fs::create_dir_all(&modules).unwrap();
        let core = Path::new(env!("CARGO_MANIFEST_DIR")).join("../node_modules/@epicenter/core");
        std::os::unix::fs::symlink(core, modules.join("core")).unwrap();
        keep(dir, "One sentence.", Some("2026-12-13T10:12:00.000Z")).unwrap();
        let output = std::process::Command::new("bun")
            .current_dir(&home)
            .args([
                "-e",
                r#"
                import { data } from './epicenter.ts';
                import assert from 'node:assert/strict';
                const [entry] = await data.dictations.list();
                assert.equal(entry.error, null);
                const { id, recordedAt, body } = entry.data;
                assert.equal(body, 'One sentence.');
                assert.equal(recordedAt, '2026-12-13T10:12:00.000Z');
                assert.equal((await data.dictations.patch(id, {body:'Corrected.'})).error, null);
            "#,
            ])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let item = list(dir).unwrap().pop().unwrap();
        assert_eq!(item.body, "Corrected.");
        // Put a Bun writer inside the read-to-replace window. Its update
        // must be visible when the native editor checks its old draft.
        let mut racing = std::process::Command::new("bun")
            .current_dir(&home)
            .args([
                "-e",
                r#"import { withDictations } from './epicenter.ts';
             await withDictations(process.cwd(), async records => {
               await Bun.write("locked","yes");
               await Bun.sleep(150);
               const result=await records.patch(process.argv[1],{body:"Changed in Core"});
               if (result.error) throw Error(result.error.message);
             });"#,
                &item.id,
            ])
            .spawn()
            .unwrap();
        for _ in 0..300 {
            if home.join("locked").exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(home.join("locked").exists());
        assert!(change(dir, &item.id, &item.body, Some("Old draft")).is_err());
        assert!(racing.wait().unwrap().success());
        assert_eq!(list(dir).unwrap()[0].body, "Changed in Core");
        change(dir, &item.id, "Changed in Core", None).unwrap();
        let retry=std::process::Command::new("bun").current_dir(&home)
          .args(["-e",r#"import { data } from './epicenter.ts';
          import assert from 'node:assert/strict';
          assert.equal((await data.dictations.create(process.argv[1], {body:'Old.'})).error?.name,'Misfit');"#,&item.id])
          .output().unwrap();
        assert!(
            retry.status.success(),
            "{}",
            String::from_utf8_lossy(&retry.stderr)
        );
        assert!(list(dir).unwrap().is_empty());
    }
}
