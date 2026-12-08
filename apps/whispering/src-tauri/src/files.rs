//! Whispering's folder on the desktop: the app's local data directory.
//! Only Rust reads and writes in it, and the page asks through commands.
//! Here are the two text files a person edits beside `settings.json`
//! ([`TextFile`]: read, written whole, deleted), how much the recordings
//! hold (`recordings_size`), and showing the folder in the system's file
//! manager (`files_reveal`). Notes are `recordings.rs`'s and the settings
//! `settings.rs`'s.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri::{AppHandle, Manager, Runtime};

/// The app's local data directory, which holds `settings.json`,
/// `recordings/` and `working/`.
pub fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|error| {
        format!("The system did not say where Whispering keeps its files: {error}")
    })
}

/// Replace the file at `path` with `contents`, whole or not at all. The
/// bytes go to `<path>.<n>.tmp` beside it and are flushed to the disk before
/// the rename, so a crash or a power loss leaves the old file or the new
/// one, never an empty one. Each write has its own temporary file, so two
/// writes of one file at once never write into the same one: the last
/// renamed is what the file holds, whole.
pub fn replace(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static WRITES: AtomicU64 = AtomicU64::new(0);
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", WRITES.fetch_add(1, Ordering::Relaxed)));
    let mut file = std::fs::File::create(&temporary)?;
    file.write_all(contents)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&temporary, path)
}

/// The folder in the data directory that holds every recording's note, and
/// the audio of each one the worker does not have.
pub const RECORDINGS: &str = "recordings";

/// The folder in the data directory that holds what is not finished yet:
/// the recording the microphone is writing, and the ones handed to the
/// worker (`worker.rs`).
pub const WORKING: &str = "working";

/// The `recordings/` folder.
pub fn recordings_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    data_dir(app).map(|data| data.join(RECORDINGS))
}

/// The `working/` folder.
pub fn working_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    data_dir(app).map(|data| data.join(WORKING))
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

/// How many bytes the recordings hold, notes and audio together.
#[tauri::command]
#[specta::specta]
pub async fn recordings_size<R: Runtime>(app: AppHandle<R>) -> Result<u64, String> {
    in_data(app, |data| size(&data.join(RECORDINGS))).await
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

/// Show Whispering's folder in the system's file manager.
#[tauri::command]
#[specta::specta]
pub fn files_reveal<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = data_dir(&app)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|error| format!("The folder could not be opened: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_file_is_written_whole_ending_in_one_newline_and_read_back() {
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
    }

    /// Settings and text files are written with no lock: two writes at once
    /// leave one of them, whole, and nothing beside it.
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

    #[test]
    fn a_deleted_text_file_reads_as_none_and_deleting_it_again_is_no_error() {
        let dir = tempfile::tempdir().unwrap();
        let file = TextFile::CleanupPrompt;
        file.write(dir.path(), "Be brief.").unwrap();
        file.delete(dir.path()).unwrap();
        file.delete(dir.path()).unwrap();
        assert_eq!(file.read(dir.path()).unwrap(), None);
    }

    #[test]
    fn a_text_file_that_is_not_utf8_reads_with_its_bad_bytes_replaced() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("cleanup.md"), [b'o', b'k', 0xff]).unwrap();
        assert_eq!(
            TextFile::CleanupPrompt.read(dir.path()).unwrap().as_deref(),
            Some("ok\u{fffd}")
        );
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
