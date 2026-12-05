//! The audio a transcription reads: a recording, named by its id, or any
//! audio file, named by its absolute path. `servers::transcribe` and
//! `local::transcribe_local` both take one and read it here, so the page
//! never carries the audio, and the file system plugin's scope stays the
//! app's own folder: a file elsewhere is read by Rust, not by the page.

use std::path::{Path, PathBuf};

use serde::Deserialize;

/// What to transcribe, as the page names it:
/// `{ "kind": "recording", "id": ... }` or `{ "kind": "file", "path": ... }`.
#[derive(Debug, Clone, PartialEq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AudioSource {
    /// The recording `id`'s audio, `<id>.webm` in `recordings/`.
    Recording { id: String },
    /// The audio file at `path`, which must be absolute: the app's working
    /// folder is not the caller's, so a relative path means nothing here.
    File { path: String },
}

impl AudioSource {
    /// The file this audio is in, given the `recordings` folder, or the
    /// sentence that says why it names none.
    pub fn path(
        &self,
        recordings: impl FnOnce() -> Result<PathBuf, String>,
    ) -> Result<PathBuf, String> {
        match self {
            Self::Recording { id } if is_bare_name(id) => {
                Ok(recordings()?.join(format!("{id}.webm")))
            }
            Self::Recording { id } => Err(format!("{id:?} is not a recording")),
            Self::File { path } if !Path::new(path).is_absolute() => {
                Err(format!("{path:?} is not an absolute path"))
            }
            // Only a file named as audio is read, so a request for any other
            // file, such as a key, cannot send it to a transcription server.
            Self::File { path } if media_type(Path::new(path)) == NOT_AUDIO => Err(format!(
                "{path:?} is not an audio file: name a .webm, .m4a, .mp4, .aac, .mp3, .wav, .ogg, .opus or .flac file"
            )),
            Self::File { path } => Ok(PathBuf::from(path)),
        }
    }

    /// The bytes of the audio at `path`, which `path()` answered, or the
    /// sentence that says why they could not be read.
    pub fn read(&self, path: &Path) -> Result<Vec<u8>, String> {
        std::fs::read(path).map_err(|error| match (self, error.kind()) {
            (Self::Recording { .. }, std::io::ErrorKind::NotFound) => {
                "This recording's audio is gone.".to_string()
            }
            (Self::Recording { .. }, _) => {
                format!("This recording's audio could not be read: {error}")
            }
            (Self::File { .. }, std::io::ErrorKind::NotFound) => {
                format!("{} is not there.", path.display())
            }
            (Self::File { .. }, _) => format!("{} could not be read: {error}", path.display()),
        })
    }
}

/// Whether `id` names a file in `recordings/` and nothing outside it:
/// letters, digits, `-` and `_` only.
pub fn is_bare_name(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// The media type a server is told the file at `path` holds, from its
/// extension. A server reads the bytes either way; this names them.
pub fn media_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase);
    match extension.as_deref() {
        Some("webm") => "audio/webm",
        Some("m4a" | "mp4" | "aac") => "audio/mp4",
        Some("mp3" | "mpeg" | "mpga") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        Some("flac") => "audio/flac",
        _ => NOT_AUDIO,
    }
}

/// What `media_type` answers for a name that is not audio.
const NOT_AUDIO: &str = "application/octet-stream";

#[cfg(test)]
mod tests {
    use super::*;

    fn recordings() -> Result<PathBuf, String> {
        Ok(PathBuf::from("/data/recordings"))
    }

    fn file(path: &str) -> AudioSource {
        AudioSource::File {
            path: path.to_string(),
        }
    }

    #[test]
    fn a_recording_id_is_a_bare_name() {
        assert!(is_bare_name("2026-10-30T22-41-05-123Z-k3x9a2f8"));
        for refused in ["", "../a", "a/b", "a.webm", "a b"] {
            assert!(!is_bare_name(refused), "{refused}");
        }
    }

    #[test]
    fn a_recording_is_its_webm_in_the_recordings_folder() {
        let source = AudioSource::Recording {
            id: "2026-a".to_string(),
        };
        assert_eq!(
            source.path(recordings),
            Ok(PathBuf::from("/data/recordings/2026-a.webm"))
        );
        let outside = AudioSource::Recording {
            id: "../settings".to_string(),
        };
        assert!(outside.path(recordings).is_err());
    }

    #[test]
    fn a_file_must_be_named_by_an_absolute_path() {
        let absolute = std::env::temp_dir().join("talk.m4a");
        let absolute = absolute.to_str().unwrap();
        assert_eq!(file(absolute).path(recordings), Ok(PathBuf::from(absolute)));
        for relative in ["talk.m4a", "./talk.m4a", "../talk.m4a", ""] {
            assert!(file(relative).path(recordings).is_err(), "{relative:?}");
        }
    }

    #[test]
    fn a_file_not_named_as_audio_is_refused() {
        for refused in [
            "/Users/me/.ssh/id_ed25519",
            "/etc/passwd",
            "/a/notes.txt",
            "/a/b.",
        ] {
            assert!(file(refused).path(recordings).is_err(), "{refused}");
        }
    }

    #[test]
    fn a_file_is_read_and_a_missing_one_is_named() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("talk.wav");
        std::fs::write(&path, b"AUDIO").unwrap();
        let source = file(path.to_str().unwrap());
        assert_eq!(source.read(&path), Ok(b"AUDIO".to_vec()));
        let gone = dir.path().join("gone.wav");
        assert_eq!(
            source.read(&gone),
            Err(format!("{} is not there.", gone.display()))
        );
    }

    #[test]
    fn the_page_names_a_source_by_kind() {
        let source: AudioSource =
            serde_json::from_str(r#"{ "kind": "file", "path": "/a/talk.m4a" }"#).unwrap();
        assert_eq!(source, file("/a/talk.m4a"));
        let source: AudioSource =
            serde_json::from_str(r#"{ "kind": "recording", "id": "2026-a" }"#).unwrap();
        assert_eq!(
            source,
            AudioSource::Recording {
                id: "2026-a".to_string()
            }
        );
    }

    #[test]
    fn a_file_is_named_by_its_extension() {
        assert_eq!(media_type(Path::new("/a/b.webm")), "audio/webm");
        assert_eq!(media_type(Path::new("/a/b.M4A")), "audio/mp4");
        assert_eq!(media_type(Path::new("/a/b.mp3")), "audio/mpeg");
        assert_eq!(media_type(Path::new("/a/b")), "application/octet-stream");
    }
}
