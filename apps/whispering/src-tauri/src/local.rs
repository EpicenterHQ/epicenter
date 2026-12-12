//! Run the worker's recording through the local model off the async runtime.

use tauri::{AppHandle, Runtime};
use tauri_plugin_epicenter_transcription::{model_cache, TranscriptionHints, TranscriptionOutcome};

use crate::worker::Unheard;

pub async fn transcribe_local<R: Runtime>(
    app: AppHandle<R>,
    audio: Vec<u8>,
    vocabulary: Vec<String>,
    model: String,
    language: Option<String>,
) -> Result<String, Unheard> {
    let cache = model_cache(&app).map_err(Unheard::failed)?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let hints = TranscriptionHints {
            language,
            vocabulary,
        };
        cache.transcribe_bytes(model, &audio, hints)
    })
    .await
    .map_err(|error| Unheard::failed(format!("Transcription stopped: {error}")))??;
    Ok(match outcome {
        TranscriptionOutcome::Transcribed { text, .. } => text,
        TranscriptionOutcome::EmptyAudio => String::new(),
    })
}
