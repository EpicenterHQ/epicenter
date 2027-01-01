//! Whispering's folder on the desktop: the app's local data directory.
//! Only Rust reads and writes in it, and the page asks through commands.
//! Here are the two text files a person edits beside `settings.json`
//! ([`TextFile`]: read, written whole, deleted), how much the recordings
//! hold (`recordings_size`), and showing the folder in the system's file
//! manager (`files_reveal`). See `recordings.rs` for History and `settings.rs`
//! for desktop preferences.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri::{AppHandle, Manager, Runtime};

/// The app's local data directory, which holds `settings.json`,
/// `whispering.sqlite` and `recordings/`.
pub fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|error| {
        format!("The system did not say where Whispering keeps its files: {error}")
    })
}

/// Replace the file at `path` with `contents`, whole or not at all. The
/// temporary file is flushed beside the destination. Dropping it on
/// any write, sync or rename error cleans up this attempt alone.
pub fn replace(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    file.write_all(contents)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}

/// Completed recordings and transcripts live alongside the audio directory.
pub const LIBRARY: &str = "whispering.sqlite";

/// Permanent location for all captured audio.
pub const RECORDINGS: &str = "recordings";

/// Read only during legacy import.
pub const WORKING: &str = "working";

/// The `recordings/` folder.
pub fn recordings_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    data_dir(app).map(|data| data.join(RECORDINGS))
}

/// A text file a person edits in the folder, by the name it has there.
/// These two are every file the page can name, so no path crosses from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
pub enum TextFile {
    /// Words to spell as written, and `heard -> written` replacements
    /// (`dictionary.rs`). Without it the dictionary is empty.
    #[serde(rename = "dictionary.txt")]
    Dictionary,
    /// The person's own cleanup prompt, as plain prose (`cleanup.rs`).
    /// Without it cleanup uses the built-in one.
    #[serde(rename = "cleanup.md")]
    CleanupPrompt,
}

impl TextFile {
    /// The file's name in the folder.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Dictionary => "dictionary.txt",
            Self::CleanupPrompt => "cleanup.md",
        }
    }

    /// The file's text in `data`, the app's data directory, or `None` when
    /// it is not there. Bytes that are not UTF-8 are replaced.
    pub fn read(self, data: &Path) -> Result<Option<String>, String> {
        match std::fs::read(data.join(self.name())) {
            Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(format!("{} could not be read: {error}", self.name())),
        }
    }

    /// Replace the file in `data` with `text`, ending in one newline, whole
    /// or not at all.
    pub fn write(self, data: &Path, text: &str) -> Result<(), String> {
        let failed = |error| format!("{} could not be saved: {error}", self.name());
        std::fs::create_dir_all(data).map_err(failed)?;
        let text = format!("{}\n", text.trim_end());
        replace(&data.join(self.name()), text.as_bytes()).map_err(failed)
    }

    /// Delete the file in `data`, so its reader falls back. One that is not
    /// there is already deleted.
    pub fn delete(self, data: &Path) -> Result<(), String> {
        match std::fs::remove_file(data.join(self.name())) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                Err(format!("{} could not be saved: {error}", self.name()))
            }
            _ => Ok(()),
        }
    }
}

/// Run blocking work and return either the operation's error or the task's.
pub async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// Run `work` on the app's data directory, off the thread that answers.
pub async fn in_data<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    work: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let data = data_dir(&app)?;
    blocking(move || work(&data)).await
}

/// The text of `file`, or null when there is none.
#[tauri::command]
#[specta::specta]
pub async fn text_file_read<R: Runtime>(
    app: AppHandle<R>,
    file: TextFile,
) -> Result<Option<String>, String> {
    in_data(app, move |data| file.read(data)).await
}

/// Replace `file` with `text`, ending in one newline.
#[tauri::command]
#[specta::specta]
pub async fn text_file_write<R: Runtime>(
    app: AppHandle<R>,
    file: TextFile,
    text: String,
) -> Result<(), String> {
    in_data(app, move |data| file.write(data, &text)).await
}

/// Delete `file`, so its reader falls back to the built-in text.
#[tauri::command]
#[specta::specta]
pub async fn text_file_delete<R: Runtime>(app: AppHandle<R>, file: TextFile) -> Result<(), String> {
    in_data(app, move |data| file.delete(data)).await
}

/// Total bytes in the recordings directory and SQLite library.
#[tauri::command]
#[specta::specta]
pub async fn recordings_size<R: Runtime>(app: AppHandle<R>) -> Result<u64, String> {
    in_data(app, library_size).await
}

fn library_size(data: &Path) -> Result<u64, String> {
    let mut bytes = size(&data.join(RECORDINGS))?;
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let name = format!("{LIBRARY}{suffix}");
        match data.join(&name).symlink_metadata() {
            Ok(meta) if meta.is_file() => bytes += meta.len(),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("{name} could not be measured: {e}")),
        }
    }
    Ok(bytes)
}

/// The bytes of the files directly in `dir`; a file that goes away while
/// they are counted is left out.
fn size(dir: &Path) -> Result<u64, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(format!("{} could not be read: {error}", dir.display())),
    };
    Ok(entries
        .filter_map(|entry| entry.ok()?.metadata().ok())
        .filter(|metadata| metadata.is_file())
        .map(|metadata| metadata.len())
        .sum())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Folder {
    Current,
    LegacyRecordings,
    LegacyFiles,
}

fn directory(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Reject reparse points, including junctions.
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    meta.is_dir()
}

// Version 7 used appDataDir (Roaming on Windows), not appLocalDataDir.
// A folder alone is not evidence of history. Never open the files.
fn legacy_folder(data: &Path) -> Option<(Folder, PathBuf)> {
    let root = data.join("com.bradenwong.whispering");
    if !directory(&root) {
        return None;
    }
    ["recordings", "transformations", "transformation-runs"]
        .into_iter()
        .find(|folder| {
            let folder = *folder;
            let path = root.join(folder);
            if !directory(&path) {
                return false;
            }
            let Ok(mut entries) = path.read_dir() else {
                return false;
            };
            entries.any(|entry| {
                let Ok(entry) = entry else { return false };
                let path = entry.path();
                let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
                    return false;
                };
                let recognized = ext.eq_ignore_ascii_case("md")
                    || (folder == "recordings"
                        && matches!(
                            ext.to_ascii_lowercase().as_str(),
                            "wav"
                                | "webm"
                                | "mp3"
                                | "ogg"
                                | "m4a"
                                | "opus"
                                | "flac"
                                | "mp4"
                                | "aac"
                        ));
                recognized && entry.file_type().is_ok_and(|kind| kind.is_file())
            })
        })
        .map(|folder| {
            if folder == RECORDINGS {
                (Folder::LegacyRecordings, root.join(RECORDINGS))
            } else {
                (Folder::LegacyFiles, root)
            }
        })
}

#[tauri::command]
#[specta::specta]
pub async fn files_legacy<R: Runtime>(app: AppHandle<R>) -> Result<Option<Folder>, String> {
    let data = app.path().data_dir().map_err(|error| error.to_string())?;
    blocking(move || Ok(legacy_folder(&data).map(|(folder, _)| folder))).await
}

// Recheck at click time. Never redirect a stale button to a different folder.
fn legacy_path(data: &Path, requested: Folder) -> Result<PathBuf, String> {
    legacy_folder(data)
        .filter(|(folder, _)| *folder == requested)
        .map(|(_, path)| path)
        .ok_or_else(|| "The Whispering 7 folder is no longer available.".to_owned())
}

/// Show a known folder in the system's file manager. The page supplies no path.
#[tauri::command]
#[specta::specta]
pub async fn files_reveal<R: Runtime>(app: AppHandle<R>, folder: Folder) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = match folder {
        Folder::Current => data_dir(&app)?,
        Folder::LegacyRecordings | Folder::LegacyFiles => {
            let data = app.path().data_dir().map_err(|error| error.to_string())?;
            blocking(move || legacy_path(&data, folder)).await?
        }
    };
    // The opener requires UTF-8. A lossy conversion could name a different folder.
    let path = dir
        .to_str()
        .ok_or("The folder path cannot be opened as text.")?;
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|error| format!("The folder could not be opened: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_recognizable_legacy_files_suggest_the_guide() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let old = data.join("com.bradenwong.whispering");
        assert_eq!(legacy_folder(data), None);
        std::fs::create_dir_all(data.join("so.epicenter.whispering/recordings")).unwrap();
        std::fs::write(
            data.join("so.epicenter.whispering/recordings/current.md"),
            "new",
        )
        .unwrap();
        std::fs::create_dir_all(old.join("recordings/folder.wav")).unwrap();
        std::fs::create_dir_all(old.join("transformations")).unwrap();
        std::fs::write(old.join("recordings/.DS_Store"), "").unwrap();
        std::fs::write(old.join("transformations/audio.wav"), "").unwrap();
        std::fs::write(old.join("other.md"), "").unwrap();
        assert_eq!(legacy_folder(data), None);
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(
                data.join("so.epicenter.whispering/recordings"),
                old.join("transformation-runs"),
            )
            .unwrap();
            symlink(old.join("other.md"), old.join("recordings/link.md")).unwrap();
            assert_eq!(legacy_folder(data), None);
        }
        for file in [
            "recordings/a.WAV",
            "recordings/a.webm",
            "recordings/a.md",
            "transformations/a.md",
            "transformation-runs/a.md",
        ] {
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("com.bradenwong.whispering").join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "original").unwrap();
            let root = temp.path().join("com.bradenwong.whispering");
            let (target, expected) = if file.starts_with("recordings/") {
                (Folder::LegacyRecordings, root.join(RECORDINGS))
            } else {
                (Folder::LegacyFiles, root)
            };
            assert_eq!(legacy_path(temp.path(), target).unwrap(), expected);
            assert_eq!(std::fs::read_to_string(path).unwrap(), "original");
        }
    }

    #[test]
    fn a_stale_recordings_button_cannot_open_another_folder() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let root = data.join("com.bradenwong.whispering");
        let recordings = root.join(RECORDINGS);
        std::fs::create_dir_all(&recordings).unwrap();
        std::fs::create_dir(root.join("transformations")).unwrap();
        std::fs::write(root.join("transformations/old.md"), "").unwrap();
        std::fs::write(recordings.join("a.wav"), "").unwrap();
        assert_eq!(
            legacy_folder(data),
            Some((Folder::LegacyRecordings, recordings.clone()))
        );
        let moved = root.join("moved");
        std::fs::rename(&recordings, &moved).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&moved, &recordings).unwrap();
        assert!(legacy_path(data, Folder::LegacyRecordings).is_err());
        assert_eq!(legacy_path(data, Folder::LegacyFiles).unwrap(), root);
        assert!(serde_json::from_str::<Folder>(r#""../../other""#).is_err());
    }

    #[test]
    fn a_missing_or_redirected_legacy_root_is_not_reopened() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let root = data.join("com.bradenwong.whispering");
        let moved = data.join("elsewhere");
        std::fs::create_dir_all(root.join("transformation-runs")).unwrap();
        std::fs::write(root.join("transformation-runs/old.md"), "original").unwrap();
        assert_eq!(legacy_path(data, Folder::LegacyFiles).unwrap(), root);
        std::fs::rename(&root, &moved).unwrap();
        assert!(legacy_path(data, Folder::LegacyFiles).is_err());
        assert!(!root.exists());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&moved, &root).unwrap();
            assert!(legacy_path(data, Folder::LegacyFiles).is_err());
        }
    }

    #[test]
    fn a_text_file_is_written_whole_ending_in_one_newline_read_back_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("not-made-yet");
        let file = TextFile::Dictionary;
        assert_eq!(file.read(&data).unwrap(), None);
        file.write(&data, "Epicenter\nkubernetes  \n\n").unwrap();
        assert_eq!(
            file.read(&data).unwrap().as_deref(),
            Some("Epicenter\nkubernetes\n")
        );
        file.write(&data, "shorter").unwrap();
        assert_eq!(file.read(&data).unwrap().as_deref(), Some("shorter\n"));
        // Nothing of the write is left beside it.
        assert_eq!(std::fs::read_dir(&data).unwrap().count(), 1);

        // Deleting it again is no error.
        file.delete(&data).unwrap();
        file.delete(&data).unwrap();
        assert_eq!(file.read(&data).unwrap(), None);

        // A file that is not UTF-8 reads with its bad bytes replaced.
        std::fs::write(data.join("cleanup.md"), [b'o', b'k', 0xff]).unwrap();
        assert_eq!(
            TextFile::CleanupPrompt.read(&data).unwrap().as_deref(),
            Some("ok\u{fffd}")
        );
    }

    /// Settings and text files are written with no lock: two writes at once
    /// leave one of them, whole, and nothing beside it.
    #[test]
    fn failed_replace_leaves_no_temporary_transcript() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        std::fs::create_dir(&path).unwrap();
        assert!(replace(&path, b"private").is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        assert!(path.is_dir());
    }

    #[test]
    fn writes_of_one_file_at_once_leave_one_of_them_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let texts: Vec<String> = (0..8)
            .map(|n| n.to_string().repeat(1000 * (n + 1)))
            .collect();
        std::thread::scope(|scope| {
            for text in &texts {
                for _ in 0..20 {
                    scope.spawn(|| replace(&path, text.as_bytes()).unwrap());
                }
            }
        });
        let held = std::fs::read_to_string(&path).unwrap();
        assert!(texts.contains(&held));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    /// The page names a file by the name it has on disk.
    #[test]
    fn a_text_file_is_named_as_the_page_names_it() {
        for file in [TextFile::Dictionary, TextFile::CleanupPrompt] {
            let named: TextFile = serde_json::from_value(file.name().into()).unwrap();
            assert_eq!(named, file);
        }
        assert!(serde_json::from_value::<TextFile>("settings.json".into()).is_err());
        assert!(serde_json::from_value::<TextFile>("../dictionary.txt".into()).is_err());
    }

    #[test]
    fn storage_includes_the_database_and_audio_but_excludes_other_app_files() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        assert_eq!(library_size(data).unwrap(), 0);
        std::fs::create_dir(data.join(RECORDINGS)).unwrap();
        std::fs::write(data.join("recordings/a.webm"), [0; 51]).unwrap();
        std::fs::write(data.join("recordings/a.md"), [0; 2]).unwrap();
        std::fs::write(data.join(LIBRARY), [0; 100]).unwrap();
        std::fs::write(data.join("whispering.sqlite-wal"), [0; 10]).unwrap();
        std::fs::write(data.join("settings.json"), [0; 5]).unwrap();
        assert_eq!(library_size(data).unwrap(), 163);
    }

    #[test]
    fn a_directory_holds_the_bytes_of_its_files_and_a_missing_one_holds_none() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("inner")).unwrap();
        std::fs::write(dir.path().join("a.webm"), [0u8; 1000]).unwrap();
        std::fs::write(dir.path().join("a.md"), "hello").unwrap();
        std::fs::write(dir.path().join("inner/b.webm"), [0u8; 50]).unwrap();
        assert_eq!(size(dir.path()).unwrap(), 1005);
        assert_eq!(size(&dir.path().join("gone")).unwrap(), 0);
    }
}
