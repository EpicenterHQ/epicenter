//! Transcribes a recording, or any audio file, on this computer, with a
//! model the transcription plugin keeps
//! (`tauri-plugin-epicenter-transcription`: transcribe.cpp, and models in
//! the shared Hugging Face cache). The page lists, downloads and
//! removes models through that plugin's own commands; this is the one
//! place that runs one, for the worker (`worker.rs`).
//!
//! Like `servers::transcribe`, it takes an `AudioSource` (a recording's id
//! or a file's absolute path) and reads the audio here, so the page never
//! carries it. It runs the model through `ModelCache::transcribe_bytes`,
//! with the dictionary's words as hints, and applies the dictionary's
//! replacements to the text (`dictionary.rs`).

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_epicenter_transcription::{
    model_cache, TranscriptionError, TranscriptionHints, TranscriptionOutcome,
};

use crate::{
    audio::AudioSource,
    dictionary::{Dictionary, Transcript},
    files,
};

/// Why audio got no text on this computer. The page switches on
/// `name`; `message` says it for a person.
#[derive(Debug, PartialEq, Serialize, specta::Type)]
#[serde(tag = "name")]
pub enum LocalError {
    /// The audio is not there, its path is not absolute, or it could not be
    /// read as audio.
    NoAudio { message: String },
    /// The model is not one Whispering knows, or is not downloaded.
    ModelMissing { message: String },
    /// The model is there and could not be loaded or run.
    Failed { message: String },
}

/// The transcript of `source`, from `model` on this computer, with the
/// dictionary's replacements applied; empty when the audio holds no sound.
/// The dictionary's words are the words to spell as written, and `language`
/// is the language spoken, as a two-letter code; each reaches a model that
/// takes it (Whisper) and is left out for one that does not (Parakeet).
/// The worker calls it (`worker.rs`), one recording at a time; it has no
/// timeout, since a model running here cannot be stopped part way.
pub async fn transcribe_local<R: Runtime>(
    app: AppHandle<R>,
    source: AudioSource,
    model: String,
    language: Option<String>,
) -> Result<Transcript, LocalError> {
    let path = source
        .path(|| files::recordings_dir(&app))
        .map_err(|message| LocalError::NoAudio { message })?;
    let data = files::data_dir(&app).map_err(|message| LocalError::NoAudio { message })?;
    let cache = model_cache(&app).map_err(|message| LocalError::Failed { message })?;
    tauri::async_runtime::spawn_blocking(move || {
        let audio = source
            .read(&path)
            .map_err(|message| LocalError::NoAudio { message })?;
        let dictionary = Dictionary::read(&data);
        let hints = TranscriptionHints {
            language,
            initial_prompt: dictionary.hint_prompt(),
        };
        match cache.transcribe_bytes(model, &audio, hints) {
            Ok(TranscriptionOutcome::Transcribed { text, .. }) => {
                Ok(dictionary.transcript(text.trim().to_string()))
            }
            Ok(TranscriptionOutcome::EmptyAudio) => Ok(dictionary.transcript(String::new())),
            Err(TranscriptionError::AudioReadError { message }) => {
                Err(LocalError::NoAudio { message })
            }
            Err(TranscriptionError::ModelUnavailable { message }) => {
                Err(LocalError::ModelMissing { message })
            }
            Err(
                TranscriptionError::ModelLoadError { message }
                | TranscriptionError::TranscriptionError { message },
            ) => Err(LocalError::Failed { message }),
        }
    })
    .await
    // The work stopped without finishing (it panicked).
    .map_err(|error| LocalError::Failed {
        message: format!("Transcription stopped: {error}"),
    })?
}
