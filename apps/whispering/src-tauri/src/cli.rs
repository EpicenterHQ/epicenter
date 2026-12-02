//! The desktop program from a terminal, with no window:
//!
//! ```text
//! whispering --transcribe-file talk.m4a
//! ```
//!
//! It runs the model chosen in the app (`transcription.local.model` in
//! `settings.json`, or the app's default before anything is saved) through
//! the same code as a take in the app (`ModelCache::transcribe_bytes`), over
//! any audio the decoder reads (WAV, MP3, AAC in MP4, Opus in WebM or Ogg).
//!
//! It prints the transcript and exits 0; audio with no speech prints an
//! empty line. A file it cannot read, a model that is not downloaded, or a
//! model that fails exits 1 with one sentence on stderr. A command line it
//! cannot read exits 2.
//!
//! It records nothing, saves nothing, and reads only the one setting.
//! Choosing and downloading the model is the app's job. The transcript is
//! the model's own words: `dictionary.txt` and cleanup are the page's, and
//! a server needs the Keychain.

use std::path::{Path, PathBuf};

use tauri_plugin_epicenter_transcription::{
    LocalTranscriptionSettings, ModelCache, TranscriptionError, TranscriptionHints,
    TranscriptionOutcome,
};

/// The model the app uses until another is chosen: the default of
/// `transcription.local.model` in `src/lib/data/settings.ts`, which a test
/// here reads to keep the two the same.
const DEFAULT_MODEL: &str =
    "handy-computer/parakeet-tdt-0.6b-v3-gguf@main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf";

/// Read `args` (without the program's name): the file to transcribe, or
/// `Ok(None)` when they ask for nothing here, so the app opens as usual.
pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Option<PathBuf>, String> {
    let mut file = None;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--transcribe-file" => {
                file = Some(PathBuf::from(
                    args.next().ok_or("--transcribe-file needs a file")?,
                ))
            }
            // What the system passes: at login, and macOS's process serial number.
            crate::autostart::HIDDEN => {}
            system if system.starts_with("-psn_") => {}
            // A flag mistyped must not open the window and leave a script waiting.
            unknown if unknown.starts_with("--") => {
                return Err(format!("{unknown} is not a flag Whispering knows"))
            }
            _ => {}
        }
    }
    Ok(file)
}

/// The app's local data directory for the app `identifier`, where Tauri
/// puts it, worked out without starting the app.
fn data_dir(identifier: &str) -> Option<PathBuf> {
    let home = || std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = home().map(|home| home.join("Library/Application Support"));
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".local/share")));
    #[cfg(target_os = "windows")]
    let _ = home;
    base.map(|base| base.join(identifier))
}

/// The model the app in `dir` runs: the one its settings name, or the
/// app's default when they name none.
fn chosen_model(dir: Option<&Path>) -> String {
    let named = || -> Option<String> {
        let text = std::fs::read_to_string(dir?.join("settings.json")).ok()?;
        let settings: serde_json::Value = serde_json::from_str(&text).ok()?;
        Some(
            settings
                .get("transcription.local.model")?
                .as_str()?
                .to_string(),
        )
    };
    named().unwrap_or_else(|| DEFAULT_MODEL.to_string())
}

/// Transcribe `file` with the model the app `identifier` chose, and print
/// the transcript. Answers the exit code.
pub fn run(file: PathBuf, identifier: &str) -> i32 {
    let model = chosen_model(data_dir(identifier).as_deref());
    match transcribe(&file, model) {
        Ok(text) => {
            println!("{text}");
            0
        }
        Err(message) => {
            eprintln!("{message}");
            1
        }
    }
}

/// The transcript of `file` from `model`, empty when nothing was said, or
/// the sentence that says why there is none.
fn transcribe(file: &Path, model: String) -> Result<String, String> {
    let audio = std::fs::read(file)
        .map_err(|error| format!("{} could not be read: {error}", file.display()))?;
    // No settings file: the model is dropped when this process ends.
    let cache = ModelCache::new(LocalTranscriptionSettings::load(PathBuf::new()));
    match cache.transcribe_bytes(model, &audio, TranscriptionHints::default()) {
        Ok(TranscriptionOutcome::Transcribed { text, .. }) => Ok(text.trim().to_string()),
        Ok(TranscriptionOutcome::EmptyAudio) => Ok(String::new()),
        Err(TranscriptionError::AudioReadError { message }) => Err(format!(
            "{} is not audio Whispering can read: {message}",
            file.display()
        )),
        Err(TranscriptionError::ModelUnavailable { message }) => Err(format!(
            "{message}. Open Whispering and download the model it is set to use."
        )),
        Err(
            TranscriptionError::ModelLoadError { message }
            | TranscriptionError::TranscriptionError { message },
        ) => Err(message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn with_nothing_asked_the_app_opens() {
        assert_eq!(parse(args("")), Ok(None));
        assert_eq!(parse(args("-psn_0_12345 --hidden")), Ok(None));
    }

    #[test]
    fn a_file_is_a_request() {
        assert_eq!(
            parse(args("--transcribe-file a.wav")),
            Ok(Some(PathBuf::from("a.wav")))
        );
    }

    #[test]
    fn a_flag_it_does_not_know_or_with_nothing_after_it_is_refused() {
        assert!(
            parse(args("--transcribe a.wav")).is_err(),
            "a mistyped flag"
        );
        assert!(
            parse(args("--transcribe-file a.wav --json")).is_err(),
            "a flag that was removed"
        );
        assert!(parse(args("--transcribe-file")).is_err());
    }

    #[test]
    fn the_model_is_the_apps_choice_or_its_default() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(chosen_model(None), DEFAULT_MODEL);
        assert_eq!(chosen_model(Some(dir.path())), DEFAULT_MODEL);
        std::fs::write(
            dir.path().join("settings.json"),
            r#"{ "transcription.local.model": "a/parakeet.gguf", "microphone": null }"#,
        )
        .unwrap();
        assert_eq!(chosen_model(Some(dir.path())), "a/parakeet.gguf");
    }

    #[test]
    fn the_default_model_is_the_one_the_page_defaults_to() {
        let settings = include_str!("../../src/lib/data/settings.ts");
        assert!(
            settings.contains(&format!("'{DEFAULT_MODEL}'")),
            "DEFAULT_MODEL no longer matches `transcription.local.model` in settings.ts"
        );
    }
}
