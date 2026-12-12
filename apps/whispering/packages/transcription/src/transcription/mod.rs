mod catalog;
mod error;
mod model_cache;

pub use catalog::{
    download_model, installed_model_path, list_models, remove_model, reveal_model, CatalogError,
    ModelInfo,
};
pub use error::TranscriptionError;
pub use model_cache::ModelCache;

/// The advisory hints an application supplies with a transcription. The model
/// is named separately. Language and vocabulary remain application-owned; nothing
/// here is retained between calls.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TranscriptionHints {
    pub language: Option<String>,
    pub vocabulary: Vec<String>,
}

/// Hints passed to the runtime. A recognizer may still skip individual terms.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AppliedHints {
    /// The language hint the runtime received. `None` means it autodetected:
    /// the caller asked for autodetect, sent nothing, or asked for a language
    /// the model does not take.
    pub language: Option<String>,
    /// Whether any dictionary terms reached the recognizer.
    pub vocabulary: bool,
}

/// Only an actual inference has a model and applied hints.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(
    tag = "outcome",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum TranscriptionOutcome {
    Transcribed {
        text: String,
        model_id: String,
        applied: AppliedHints,
    },
    /// The audio held no samples, so no model was loaded and no hint applied.
    EmptyAudio,
}
