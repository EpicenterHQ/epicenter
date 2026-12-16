//! Run the worker's recording through the local model off the async runtime.

use tauri::{AppHandle, Emitter, Runtime};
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

pub const LIVE_PREVIEW: &str = "live-preview";

#[derive(Clone, serde::Serialize, specta::Type)]
pub struct LivePreview {
    id: String,
    committed: String,
    tentative: String,
}

pub fn preview_model(settings: &crate::settings::Settings) -> Option<String> {
    use crate::settings::Transcriber;
    match settings.transcriber()? {
        Transcriber::Local { model }
            if settings.live_preview
                && tauri_plugin_epicenter_transcription::supports_streaming(&model) =>
        {
            Some(model)
        }
        _ => None,
    }
}

// Send only the tail that can fit in the overlay, even during a long recording.
fn tail(text: &str) -> String {
    let start = text.char_indices().rev().nth(159).map_or(0, |(at, _)| at);
    text[start..].to_owned()
}

/// Starts only after the recorder owns the sender. Stop never joins this
/// thread. A full or disconnected queue retires the preview for this take.
pub fn preview<R: Runtime>(
    app: AppHandle<R>,
    data: std::path::PathBuf,
    id: String,
    model: String,
    audio: std::sync::mpsc::Receiver<Vec<i16>>,
) {
    let spawned = std::thread::Builder::new()
        .name("live-preview".into())
        .spawn(move || {
            let show = |committed: &str, tentative: &str| {
                let _ = app.emit_to(
                    crate::pill::LABEL,
                    LIVE_PREVIEW,
                    LivePreview {
                        id: id.clone(),
                        committed: tail(committed),
                        tentative: tail(tentative),
                    },
                );
            };
            let result = model_cache(&app).and_then(|cache| {
                let dictionary = crate::dictionary::Dictionary::read(&data);
                cache.preview(model, audio, dictionary.terms().to_vec(), show)
            });
            show("", "");
            if let Err(error) = result {
                log::warn!("Live preview unavailable: {error}");
            }
        });
    if let Err(error) = spawned {
        log::warn!("Could not start live preview: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{Provider, Settings};

    #[test]
    fn only_enabled_local_streaming_models_get_microphone_samples() {
        let mut settings = Settings::default();
        assert_eq!(
            preview_model(&settings).as_deref(),
            Some("parakeet-unified-en-0.6b-q8_0")
        );
        settings.transcription_local_model = crate::settings::MULTILINGUAL_MODEL.into();
        assert_eq!(preview_model(&settings), None);
        let nemotron = "nemotron-labs-unified-asr-0.6b-q8_0";
        settings.transcription_local_model = nemotron.into();
        assert_eq!(preview_model(&settings).as_deref(), Some(nemotron));
        settings.live_preview = false;
        assert_eq!(preview_model(&settings), None);
        settings.live_preview = true;
        settings.transcription_provider = Provider::Server;
        settings.transcription_server_model = "test".into();
        settings.transcription_server_base_url = "https://example.com".into();
        assert_eq!(preview_model(&settings), None);
    }

    #[test]
    fn overlay_keeps_the_latest_characters_without_splitting_utf8() {
        assert_eq!(tail("short"), "short");
        assert_eq!(tail(&"ét".repeat(100)), "ét".repeat(80));
    }
}
