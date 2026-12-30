macro_rules! timing_note {
    ($($args:tt)*) => {
        {
            static ENABLED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
            if *ENABLED.get_or_init(|| std::env::var_os("WHISPERING_TIMING").is_some()) {
                log::info!(target: "epicenter::whispering::timing", "[timing] {}", format_args!($($args)*));
            }
        }
    };
}

use super::catalog::{installed_model_path, supports_language};
use super::error::{error_chain_message, TranscriptionError};
use super::{AppliedHints, TranscriptionHints, TranscriptionOutcome};
use log::{debug, info, warn};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, TryRecvError};
use std::sync::{Arc, Mutex, MutexGuard, Once};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use transcribe_cpp::{
    Backend, Feature, Model, ModelOptions, ParakeetBufferedStreamOptions, RunOptions,
    StreamExtension, StreamOptions,
};

/// Both Unified models use Parakeet buffered attention. Shorter chunks
/// show words sooner but re-encode the left context more often.
fn preview_options() -> StreamOptions {
    StreamOptions {
        family: Some(StreamExtension::ParakeetBuffered(
            ParakeetBufferedStreamOptions {
                left_ms: Some(5600),
                chunk_ms: Some(560),
                right_ms: Some(320),
            },
        )),
        ..Default::default()
    }
}

/// Resident model metadata. The identity fingerprints the bytes at load time so
/// the cache can notice the file changed underneath a stable path (a delete then
/// re-download of the same coordinate, or an external cache edit). `None`
/// identity never compares equal to a fresh read, so the cache reloads.
/// `transcribe_cpp::Model` is `Arc`-backed and cheap to hold resident; each
/// transcription opens a fresh cheap `Session` from it.
struct CachedModel {
    path: PathBuf,
    disk_identity: Option<DiskIdentity>,
    model: Model,
}

type Cached = Option<CachedModel>;

/// A requested model resolved at the point of use.
struct ResolvedModel {
    id: String,
    path: PathBuf,
    supports_language: bool,
}

/// How long after its last transcription the resident model is dropped.
const IDLE_UNLOAD: Duration = Duration::from_secs(5 * 60);

/// Owns the resident model's lifecycle: the loaded model and the clock that
/// drops it once it has sat idle for [`IDLE_UNLOAD`].
#[derive(Clone)]
pub struct ModelCache {
    /// The currently-resident model and the path it was loaded from. The mutex
    /// is held across `load` and the inference call inside `run_loaded` so
    /// concurrent transcribe calls serialize (one model fits in memory, and
    /// transcribe.cpp 0.x permits one in-flight run per model).
    cached: Arc<Mutex<Cached>>,
    /// A preview yields the model between feeds for final transcripts and removal.
    waiting: Arc<AtomicUsize>,

    /// Millis since UNIX_EPOCH of the last transcription start or completion.
    /// Atomic so the idle watcher can read it without contending with the
    /// cache mutex during long inference.
    last_activity_ms: Arc<AtomicU64>,
}

impl ModelCache {
    pub fn new() -> Self {
        Self {
            cached: Arc::new(Mutex::new(None)),
            waiting: Arc::default(),
            last_activity_ms: Arc::new(AtomicU64::new(now_millis())),
        }
    }

    /// Resolve an explicitly named catalog model: unknown and uninstalled
    /// models are refused.
    fn resolve_explicit(&self, model_id: String) -> Result<ResolvedModel, TranscriptionError> {
        let invalid = |message: String| TranscriptionError::ModelUnavailable { message };
        let supports_language = supports_language(&model_id)
            .ok_or_else(|| invalid(format!("Unknown native transcription model: {model_id}")))?;
        let path = installed_model_path(&model_id).ok_or_else(|| {
            invalid(format!(
                "Native transcription model is not installed: {model_id}"
            ))
        })?;
        Ok(ResolvedModel {
            id: model_id,
            path,
            supports_language,
        })
    }

    /// Inference over audio the caller already holds (an upload), with the
    /// requested catalog model. An unknown or uninstalled model is refused
    /// before `audio` is decoded.
    pub fn transcribe_bytes(
        &self,
        model_id: String,
        audio: &[u8],
        hints: TranscriptionHints,
    ) -> Result<TranscriptionOutcome, TranscriptionError> {
        let model = self.resolve_explicit(model_id)?;
        self.transcribe_resolved(model, audio, hints)
    }

    /// Decode `bytes` and run `model` over them.
    fn transcribe_resolved(
        &self,
        model: ResolvedModel,
        bytes: &[u8],
        hints: TranscriptionHints,
    ) -> Result<TranscriptionOutcome, TranscriptionError> {
        let samples = crate::audio::decode_to_pcm16k_mono(bytes).map_err(|error| {
            TranscriptionError::AudioReadError {
                message: error.to_string(),
            }
        })?;
        if samples.is_empty() {
            return Ok(TranscriptionOutcome::EmptyAudio);
        }
        let (text, applied) = self.run_loaded(&model, &hints, &sanitize_samples(samples))?;
        Ok(TranscriptionOutcome::Transcribed {
            text,
            model_id: model.id,
            applied,
        })
    }

    // ── Model cache + eviction ────────────────────────────────────────

    /// Drop the named model from memory if it is the resident one, waiting
    /// for a transcription with it to finish. Answers whether it was resident.
    /// The model's file stays where it is.
    pub fn unload(&self, model_id: &str) -> bool {
        let Some(path) = installed_model_path(model_id) else {
            return false;
        };
        let mut guard = self.foreground();
        if guard.as_ref().is_some_and(|cached| cached.path == path) {
            guard.take();
            debug!("[Transcription] unloaded model (asked): {}", path.display());
            return true;
        }
        false
    }

    fn foreground(&self) -> MutexGuard<'_, Cached> {
        self.waiting.fetch_add(1, Ordering::SeqCst);
        let guard = lock_cached(&self.cached);
        self.waiting.fetch_sub(1, Ordering::SeqCst);
        guard
    }

    /// Best effort only. Never queue behind a final transcription, and drop
    /// the stream without flushing it when the writer disconnects. Only the
    /// worker transcribing the complete file can produce a final result.
    pub fn preview(
        &self,
        model_id: String,
        audio: Receiver<Vec<i16>>,
        vocabulary: Vec<String>,
        mut show: impl FnMut(&str, &str),
    ) -> Result<(), String> {
        let resolved = self.resolve_explicit(model_id).map_err(|e| e.to_string())?;
        let mut samples = Vec::new();
        if !self.next_preview(&audio, &mut samples) {
            return Ok(());
        }
        let Ok(guard) = self.cached.try_lock() else {
            return Ok(());
        };
        let guard =
            Self::ensure_loaded(guard, &resolved.id, resolved.path).map_err(|e| e.to_string())?;
        let model = &guard.as_ref().expect("loaded above").model;
        if !model
            .capabilities()
            .map_err(|e| e.to_string())?
            .supports_streaming
        {
            return Ok(());
        }
        let options = run_options(
            &TranscriptionHints {
                vocabulary,
                language: None,
            },
            model.supports(Feature::Vocabulary),
            false,
        );
        let mut session = model.session().map_err(|e| e.to_string())?;
        let mut stream = session
            .stream(&options, &preview_options())
            .map_err(|e| e.to_string())?;
        while self.waiting.load(Ordering::SeqCst) == 0 {
            self.touch_activity();
            let update = stream.feed(&samples).map_err(|e| e.to_string())?;
            if update.result_changed {
                let text = stream.text();
                show(&text.committed, &text.tentative);
            }
            if !self.next_preview(&audio, &mut samples) {
                break;
            }
        }
        Ok(())
    }

    /// Feed at most once per 160 ms of audio. Drain queued chunks before
    /// inference so closing a backed-up channel discards the entire backlog.
    fn next_preview(&self, audio: &Receiver<Vec<i16>>, samples: &mut Vec<f32>) -> bool {
        samples.clear();
        while self.waiting.load(Ordering::SeqCst) == 0 {
            let chunk = match audio.try_recv() {
                Ok(chunk) => chunk,
                Err(TryRecvError::Disconnected) => return false,
                Err(TryRecvError::Empty) if samples.len() >= 2_560 => return true,
                Err(TryRecvError::Empty) => match audio.recv_timeout(Duration::from_millis(40)) {
                    Ok(chunk) => chunk,
                    Err(RecvTimeoutError::Disconnected) => return false,
                    Err(RecvTimeoutError::Timeout) => continue,
                },
            };
            // Abandon a preview over two seconds behind.
            if samples.len() + chunk.len() > 32_000 {
                return false;
            }
            samples.extend(chunk.into_iter().map(|s| f32::from(s) / 32_768.0));
        }
        false
    }

    /// Hold the cache lock across load. If `(path, identity)` matches the cache,
    /// reuse; otherwise drop and load fresh under the same lock. The model loads
    /// lazily here, on the transcription that needs it.
    fn ensure_loaded<'a>(
        mut guard: MutexGuard<'a, Cached>,
        model_id: &str,
        model_path: PathBuf,
    ) -> Result<MutexGuard<'a, Cached>, TranscriptionError> {
        // Fingerprint the bytes on disk now and reuse only when they match what
        // the resident model was loaded from. A delete + re-download of the same
        // coordinate, or an external cache edit, changes the identity even though
        // the path is unchanged, so the stale resident model is dropped and
        // reloaded.
        let current_identity = disk_identity(&model_path);
        let reuse = matches!(
            &*guard,
            Some(cached)
                if cached.path == model_path
                    && current_identity.is_some()
                    && current_identity == cached.disk_identity
        );

        if reuse {
            timing_note!("model.load warm-reuse model={}", model_id);
            return Ok(guard);
        }

        let _ = guard.take();
        let started = Instant::now();
        match load_gguf_model(&model_path) {
            Ok(model) => {
                let elapsed_ms = started.elapsed().as_millis() as u64;
                debug!(
                    "[Transcription] model loaded: {} ({}ms)",
                    model_path.display(),
                    elapsed_ms
                );
                timing_note!("model.load COLD {elapsed_ms}ms model={}", model_id);
                *guard = Some(CachedModel {
                    path: model_path,
                    disk_identity: current_identity,
                    model,
                });
            }
            Err(message) => {
                return Err(TranscriptionError::ModelLoadError { message });
            }
        }

        Ok(guard)
    }

    /// Run one batch transcription on the resident model, loading it
    /// first if needed. Holds the cache lock across load and inference. Returns
    /// the text alongside the hints the run actually applied.
    fn run_loaded(
        &self,
        resolved: &ResolvedModel,
        hints: &TranscriptionHints,
        samples: &[f32],
    ) -> Result<(String, AppliedHints), TranscriptionError> {
        self.touch_activity();
        let guard = Self::ensure_loaded(self.foreground(), &resolved.id, resolved.path.clone())?;

        let model = &guard.as_ref().expect("cache slot populated above").model;
        let started = Instant::now();
        let result = run_gguf(model, samples, hints, resolved.supports_language);
        let elapsed_ms = started.elapsed().as_millis() as u64;
        timing_note!("model.inference {elapsed_ms}ms model={}", resolved.id);
        self.touch_activity();
        // An inference failure leaves the model resident so the next call can
        // reuse it (the failure may be a transient FFI or input issue).
        result
    }

    fn touch_activity(&self) {
        self.last_activity_ms.store(now_millis(), Ordering::Relaxed);
    }

    /// Drop the resident model if the cache isn't mid-transcription, returning
    /// the path it unloaded (or `None` when busy or already empty). Uses
    /// `try_lock` so it never blocks behind an in-flight run: a busy cache keeps
    /// its model, which the next transcription reloads against its per-call spec
    /// anyway.
    fn try_unload(&self) -> Option<PathBuf> {
        let mut guard = self.cached.try_lock().ok()?;
        guard.take().map(|cached| cached.path)
    }

    // ── Idle watcher ──────────────────────────────────────────────────

    /// Start the background idle watcher. Spawns one task on the Tauri
    /// async runtime; safe to call once at setup.
    pub fn start_idle_watcher(&self) {
        let cache = self.clone();
        tauri::async_runtime::spawn(async move {
            let tick = Duration::from_secs(10);
            loop {
                tokio::time::sleep(tick).await;
                cache.tick_idle();
            }
        });
    }

    fn tick_idle(&self) {
        let idle = Duration::from_millis(
            now_millis().saturating_sub(self.last_activity_ms.load(Ordering::Relaxed)),
        );
        if idle < IDLE_UNLOAD {
            return;
        }
        // A long transcription in progress just postpones eviction to the next
        // tick (try_unload's try_lock) instead of blocking the watcher.
        if let Some(path) = self.try_unload() {
            debug!(
                "[Transcription] unloaded model (idle {}s): {}",
                idle.as_secs(),
                path.display()
            );
        }
    }
}

/// Load a GGUF model through transcribe.cpp, initializing the compute backends
/// once on first use. The backend (Metal / Vulkan / CPU) is chosen per target.
fn load_gguf_model(model_path: &Path) -> Result<Model, String> {
    init_transcribe_cpp_backends();
    let options = ModelOptions {
        backend: default_backend(),
        // Other tools can replace a cached model while it is resident.
        no_mmap: true,
        ..Default::default()
    };
    Model::load_with(model_path, &options).map_err(|e| {
        format!(
            "Failed to load GGUF model {}: {}",
            model_path.display(),
            error_chain_message(&e)
        )
    })
}

/// Vocabulary is a runtime capability. Language selection comes from the
/// catalog because the runtime has no feature query for it.
fn run_options(hints: &TranscriptionHints, vocabulary: bool, language: bool) -> RunOptions {
    RunOptions {
        language: hints
            .language
            .clone()
            .filter(|code| language && !code.is_empty()),
        vocabulary: if vocabulary {
            hints.vocabulary.clone()
        } else {
            Vec::new()
        },
        ..Default::default()
    }
}

fn run_gguf(
    model: &Model,
    samples: &[f32],
    hints: &TranscriptionHints,
    accepts_language: bool,
) -> Result<(String, AppliedHints), TranscriptionError> {
    let mut session = model
        .session()
        .map_err(|e| TranscriptionError::ModelLoadError {
            message: format!(
                "Failed to create transcription session: {}",
                error_chain_message(&e)
            ),
        })?;

    let run_options = run_options(
        hints,
        session.model().supports(Feature::Vocabulary),
        accepts_language,
    );
    let applied = AppliedHints {
        language: run_options.language.clone(),
        vocabulary: !run_options.vocabulary.is_empty(),
    };

    session
        .run(samples, &run_options)
        .map(|transcript| (transcript.text.trim().to_string(), applied))
        .map_err(|e| TranscriptionError::TranscriptionError {
            message: error_chain_message(&e),
        })
}

static INIT_TRANSCRIBE_CPP: Once = Once::new();

/// Initialize the transcribe-cpp compute backends exactly once.
///
/// `init_backends_default()` scans the directory of the loaded `libtranscribe`
/// for its dlopen'd ggml modules, exactly our bundle layout on every target
/// (Linux `/usr/lib` on the `$ORIGIN/../lib` rpath; x86_64 Windows the install
/// root beside the exe; a dev build loads from the sys crate's own output dir).
/// A no-op on the static targets (macOS Metal, aarch64 Windows): the backends
/// are compiled in.
fn init_transcribe_cpp_backends() {
    INIT_TRANSCRIBE_CPP.call_once(|| {
        transcribe_cpp::init_logging();
        match transcribe_cpp::init_backends_default() {
            Ok(()) => {
                let devices = transcribe_cpp::devices();
                info!(
                    "transcribe-cpp initialized with {} compute device(s)",
                    devices.len()
                );
            }
            Err(e) => warn!("Failed to initialize transcribe-cpp backends: {}", e),
        }
    });
}

/// Called after backend discovery. An explicit Vulkan request fails when
/// no Vulkan device is registered, even if the CPU backend is available.
fn default_backend() -> Backend {
    #[cfg(target_os = "macos")]
    {
        Backend::Metal
    }
    #[cfg(any(target_os = "linux", all(windows, target_arch = "x86_64")))]
    {
        if transcribe_cpp::backend_available(Backend::Vulkan) {
            Backend::Vulkan
        } else {
            Backend::Cpu
        }
    }
    #[cfg(not(any(
        target_os = "macos",
        all(windows, target_arch = "x86_64"),
        target_os = "linux"
    )))]
    {
        Backend::Cpu
    }
}

/// Replace NaN/Inf with 0.0 and cap length so a malformed sample buffer never
/// reaches the ggml FFI boundary (where a `GGML_ASSERT` would abort the process
/// and bypass any Rust-level recovery). Cheap insurance against the most common
/// abort class.
fn sanitize_samples(mut samples: Vec<f32>) -> Vec<f32> {
    // Cap at one hour of mono 16kHz audio. Beyond this we don't run inference
    // reliably anyway and the FE imposes its own caps; this is a backstop
    // against integer overflow or pathological inputs.
    const MAX_SAMPLES: usize = 16_000 * 60 * 60;
    if samples.len() > MAX_SAMPLES {
        warn!(
            "[Transcription] truncating {} samples to MAX_SAMPLES ({})",
            samples.len(),
            MAX_SAMPLES
        );
        samples.truncate(MAX_SAMPLES);
    }
    for s in samples.iter_mut() {
        if !s.is_finite() {
            *s = 0.0;
        }
    }
    samples
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Lock the cache slot, recovering from poisoning by clearing the cached model
/// so the next caller reloads from scratch instead of reusing corrupted state
/// from a previous panic.
fn lock_cached(cached: &Mutex<Cached>) -> MutexGuard<'_, Cached> {
    cached.lock().unwrap_or_else(|poisoned| {
        warn!(
            "[Transcription] Cache mutex was poisoned from previous panic, clearing state to force reload..."
        );
        let mut recovered = poisoned.into_inner();
        *recovered = None;
        recovered
    })
}

/// Cheap fingerprint of the bytes a resident model was loaded from, used to
/// notice when the file at a stable path changed underneath the cache (a delete
/// + re-download of the same coordinate, or an external cache edit). `len`
/// catches a swap to a different file; `mtime` catches a same-size rewrite.
#[derive(Clone, PartialEq, Eq, Debug)]
struct DiskIdentity {
    len: u64,
    mtime: Option<SystemTime>,
}

/// Read the disk identity of a resolved model path, following symlinks so the
/// identity reflects the bytes transcribe.cpp actually reads (HF cache pointers
/// are symlinks into `blobs/`). Returns `None` when the path cannot be stat'd,
/// which the cache treats as "cannot confirm reuse" and reloads.
fn disk_identity(path: &Path) -> Option<DiskIdentity> {
    let meta = std::fs::metadata(path).ok()?;
    Some(DiskIdentity {
        len: meta.len(),
        mtime: meta.modified().ok(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(target_os = "linux", all(windows, target_arch = "x86_64")))]
    #[test]
    fn local_models_only_request_vulkan_when_available() {
        init_transcribe_cpp_backends();
        assert_eq!(
            default_backend() == Backend::Vulkan,
            transcribe_cpp::backend_available(Backend::Vulkan)
        );
    }

    #[test]
    fn preview_batches_pcm_and_discards_backlog_on_stop_or_overflow() {
        let cache = ModelCache::new();
        let (send, receive) = std::sync::mpsc::sync_channel(3);
        let mut samples = vec![];
        send.send(vec![i16::MIN; 1280]).unwrap();
        send.send(vec![16384; 1280]).unwrap();
        assert!(cache.next_preview(&receive, &mut samples));
        assert_eq!(samples.len(), 2560);
        assert_eq!(samples[0], -1.0);
        assert_eq!(samples[2559], 0.5);
        send.send(vec![0; 32001]).unwrap();
        assert!(!cache.next_preview(&receive, &mut samples));
        send.send(vec![0; 2560]).unwrap();
        drop(send);
        assert!(!cache.next_preview(&receive, &mut samples));
    }

    #[test]
    fn unknown_explicit_model_is_refused_before_audio_is_decoded() {
        let cache = ModelCache::new();
        // Decoding these bytes would answer AudioReadError.
        assert!(matches!(
            cache.transcribe_bytes(
                "unknown-recorded-model".into(),
                b"not audio",
                TranscriptionHints::default(),
            ),
            Err(TranscriptionError::ModelUnavailable { message })
                if message.contains("unknown-recorded-model")
        ));
    }

    #[test]
    fn vocabulary_keeps_phrases_intact_and_is_independent_of_language() {
        let hints = TranscriptionHints {
            language: Some("fr".into()),
            vocabulary: vec!["Codex".into(), "San Francisco".into()],
        };
        let options = run_options(&hints, true, false);
        assert_eq!(options.vocabulary, hints.vocabulary);
        assert_eq!(options.language, None);
        let options = run_options(&hints, false, true);
        assert!(options.vocabulary.is_empty());
        assert_eq!(options.language, hints.language);
        let empty = run_options(&TranscriptionHints::default(), true, true);
        assert!(empty.vocabulary.is_empty());
        assert_eq!(empty.language, None);
    }

    /// Empty audio ran no model, so the outcome must not name one or claim a
    /// hint was applied.
    #[test]
    fn empty_audio_claims_no_model_and_no_applied_hints() {
        let outcome = TranscriptionOutcome::EmptyAudio;
        let encoded = serde_json::to_string(&outcome).unwrap();
        assert_eq!(encoded, "{\"outcome\":\"empty-audio\"}");
    }

    #[test]
    fn sanitize_replaces_nonfinite_samples() {
        let cleaned = sanitize_samples(vec![1.0, f32::NAN, f32::INFINITY, -0.5, f32::NEG_INFINITY]);
        assert_eq!(cleaned, vec![1.0, 0.0, 0.0, -0.5, 0.0]);
    }

    #[test]
    fn disk_identity_changes_on_file_rewrite() {
        let dir = std::env::temp_dir().join(format!(
            "epicenter-whispering-id-file-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("model.gguf");

        // A swap to a different model: a different size alone changes identity.
        std::fs::write(&path, b"first").unwrap();
        let first = disk_identity(&path).expect("identity");
        std::fs::write(&path, b"second-and-longer").unwrap();
        let second = disk_identity(&path).expect("identity after size change");
        assert_ne!(first, second, "a size change changes identity");

        // A same-size re-download a tick later: equal length, so only mtime can
        // carry the difference. "thirdx-and-longer" matches "second-and-longer".
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(&path, b"thirdx-and-longer").unwrap();
        let third = disk_identity(&path).expect("identity after same-size rewrite");
        assert_eq!(
            b"second-and-longer".len(),
            b"thirdx-and-longer".len(),
            "test fixture must be same-size to exercise the mtime path"
        );
        assert_ne!(
            second, third,
            "a same-size rewrite changes identity via mtime"
        );

        std::fs::remove_dir_all(&dir).ok();
    }
}

#[cfg(test)]
mod explicit_inference_evidence {
    use super::*;

    #[test]
    #[ignore = "requires EPICENTER_NATIVE_AUDIO and the already cached Whisper Tiny model; never downloads"]
    fn cached_model_transcribes_uploaded_audio() {
        let audio = std::fs::read(std::env::var("EPICENTER_NATIVE_AUDIO").expect("fixture path"))
            .expect("fixture audio");
        let invalid: &[u8] = b"invalid audio";
        let empty: &[u8] = b"";
        let cache = ModelCache::new();
        let id = "handy-computer/whisper-tiny-gguf@main/whisper-tiny-Q8_0.gguf";
        assert!(cache
            .transcribe_bytes("unknown".into(), &audio, TranscriptionHints::default())
            .is_err());
        assert!(cache
            .transcribe_bytes(id.into(), invalid, TranscriptionHints::default())
            .is_err());
        assert_eq!(
            cache
                .transcribe_bytes(id.into(), empty, TranscriptionHints::default())
                .expect("empty audio succeeds"),
            TranscriptionOutcome::EmptyAudio
        );
        assert!(
            cache.cached.lock().unwrap().is_none(),
            "empty audio loads no model"
        );
        let outcome = cache
            .transcribe_bytes(
                id.into(),
                &audio,
                TranscriptionHints {
                    language: Some("en".into()),
                    vocabulary: vec!["Codex".into(), "brown fox".into()],
                },
            )
            .expect("native inference");
        let TranscriptionOutcome::Transcribed {
            text,
            model_id,
            applied,
        } = outcome
        else {
            panic!("speech fixture produced an empty-audio outcome");
        };
        eprintln!("EXPLICIT NATIVE TRANSCRIPTION: {text}");
        assert!(!text.trim().is_empty());
        assert_eq!(model_id, id);
        assert_eq!(applied.language.as_deref(), Some("en"));
        assert!(applied.vocabulary);
    }

    #[test]
    #[ignore = "requires EPICENTER_NATIVE_AUDIO and cached SenseVoice Small"]
    fn sensevoice_detects_the_language_instead_of_using_a_saved_server_hint() {
        let id = "sensevoice-small-q8_0";
        let audio = std::fs::read(std::env::var("EPICENTER_NATIVE_AUDIO").unwrap()).unwrap();
        let hints = TranscriptionHints {
            language: Some("fr".into()),
            ..Default::default()
        };
        let TranscriptionOutcome::Transcribed {
            text,
            model_id,
            applied,
        } = ModelCache::new()
            .transcribe_bytes(id.into(), &audio, hints)
            .unwrap()
        else {
            panic!("expected speech")
        };
        eprintln!("SenseVoice: {text}");
        assert!(!text.is_empty());
        assert_eq!(model_id, id);
        assert_eq!(applied.language, None);
    }

    #[test]
    #[ignore = "requires EPICENTER_NATIVE_AUDIO and cached Parakeet TDT v3"]
    fn parakeet_accepts_dictionary_terms() {
        let audio = std::fs::read(std::env::var("EPICENTER_NATIVE_AUDIO").unwrap()).unwrap();
        let id = "handy-computer/parakeet-tdt-0.6b-v3-gguf@main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf";
        let hints = TranscriptionHints {
            language: Some("en".into()),
            vocabulary: vec!["Codex".into(), "brown fox".into()],
        };
        let TranscriptionOutcome::Transcribed { text, applied, .. } = ModelCache::new()
            .transcribe_bytes(id.into(), &audio, hints)
            .unwrap()
        else {
            panic!("expected speech")
        };
        eprintln!("Parakeet: {text}");
        assert!(!text.is_empty());
        assert!(applied.vocabulary);
        assert_eq!(applied.language, None);
    }

    #[test]
    #[ignore = "requires several seconds of English speech in EPICENTER_NATIVE_AUDIO and cached Parakeet Unified"]
    fn parakeet_unified_transcribes_and_streams_english() {
        check_unified("parakeet-unified-en-0.6b-q8_0");
    }

    #[test]
    #[ignore = "requires several seconds of speech in EPICENTER_NATIVE_AUDIO and cached Nemotron Unified"]
    fn nemotron_unified_transcribes_and_streams() {
        check_unified("nemotron-labs-unified-asr-0.6b-q8_0");
    }

    fn check_unified(id: &str) {
        let audio = std::fs::read(std::env::var("EPICENTER_NATIVE_AUDIO").unwrap()).unwrap();
        let cache = ModelCache::new();
        let hints = TranscriptionHints {
            language: Some("fr".into()),
            vocabulary: vec!["brown fox".into()],
        };
        let TranscriptionOutcome::Transcribed { text, applied, .. } = cache
            .transcribe_bytes(id.into(), &audio, hints.clone())
            .unwrap()
        else {
            panic!("expected speech")
        };
        assert!(!text.is_empty());
        assert!(applied.vocabulary);
        assert_eq!(applied.language, None);
        let samples = crate::audio::decode_to_pcm16k_mono(&audio).unwrap();
        let cached = cache.cached.lock().unwrap();
        let model = &cached.as_ref().unwrap().model;
        assert!(model.capabilities().unwrap().supports_streaming);
        let mut session = model.session().unwrap();
        let options = run_options(&hints, applied.vocabulary, false);
        let mut stream = session.stream(&options, &preview_options()).unwrap();
        let mut preview = false;
        // Feed 160 ms at a time, as a microphone would.
        for chunk in samples.chunks(2_560) {
            let update = stream.feed(chunk).unwrap();
            if update.result_changed && !stream.text().display().trim().is_empty() {
                preview = true;
            }
        }
        assert!(preview);
        assert!(stream.finalize().unwrap().is_final);
        assert!(!stream.text().full.trim().is_empty());
        eprintln!(
            "batch: {text}; stream: {}; vocabulary: {}",
            stream.text().full,
            applied.vocabulary
        );
    }

    #[test]
    #[ignore = "requires several seconds of English speech in EPICENTER_NATIVE_AUDIO and cached Parakeet Unified"]
    fn a_final_transcription_preempts_a_live_preview() {
        let audio = std::fs::read(std::env::var("EPICENTER_NATIVE_AUDIO").unwrap()).unwrap();
        let samples = crate::audio::decode_to_pcm16k_mono(&audio).unwrap();
        let cache = ModelCache::new();
        let id = "parakeet-unified-en-0.6b-q8_0";
        let (send, receive) = std::sync::mpsc::sync_channel(200);
        let (words, preview) = std::sync::mpsc::channel();
        let live = cache.clone();
        let worker = std::thread::spawn(move || {
            live.preview(id.into(), receive, vec![], |committed, tentative| {
                let text = format!("{committed}{tentative}");
                if !text.trim().is_empty() {
                    words.send(text).unwrap();
                }
            })
            .unwrap();
        });
        let mut heard = false;
        for chunk in samples.chunks(2_560) {
            send.send(chunk.iter().map(|v| (v * 32768.0) as i16).collect())
                .unwrap();
            if preview.recv_timeout(Duration::from_millis(160)).is_ok() {
                heard = true;
                break;
            }
        }
        assert!(heard, "no words while the channel was open");
        let (done, answer) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let result = cache.transcribe_bytes(id.into(), &audio, TranscriptionHints::default());
            let _ = done.send(result);
        });
        let result = answer.recv_timeout(Duration::from_secs(15));
        drop(send);
        worker.join().unwrap();
        assert!(matches!(result.unwrap().unwrap(),
            TranscriptionOutcome::Transcribed { text, .. } if !text.is_empty()));
    }
}
