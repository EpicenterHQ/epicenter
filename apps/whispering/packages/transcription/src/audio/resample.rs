//! Mono sample-rate conversion via rubato, for the decoder: any rate to
//! 16 kHz for local transcription. The resampler is fixed-input sinc with
//! BlackmanHarris2 windowing, the configuration the recorder plugin's writer
//! also uses (`tauri-plugin-epicenter-recorder/src/rate.rs`), so a recording
//! and an uploaded file reach the transcriber converted the same way.

use rubato::{
    audioadapter_buffers::direct::InterleavedSlice, Async, FixedAsync, Resampler,
    SincInterpolationParameters, SincInterpolationType, WindowFunction,
};

use super::error::AudioError;

/// Maximum ratio we configure rubato with. Sources slower than
/// `target_rate / 8` cannot be resampled.
const MAX_RATIO: f64 = 8.0;

/// Resample mono `samples` from `source_rate` to `target_rate`. Returns the
/// input untouched if the rates already match or the input is empty.
pub fn resample_mono(
    samples: Vec<f32>,
    source_rate: u32,
    target_rate: u32,
) -> Result<Vec<f32>, AudioError> {
    if source_rate == target_rate || samples.is_empty() {
        return Ok(samples);
    }

    let ratio = target_rate as f64 / source_rate as f64;
    if ratio > MAX_RATIO {
        return Err(AudioError::resample(format!(
            "source rate {source_rate} Hz too far below target rate {target_rate} Hz",
        )));
    }

    let params = SincInterpolationParameters {
        sinc_len: 64,
        f_cutoff: Some(0.95),
        interpolation: SincInterpolationType::Linear,
        oversampling_factor: 128,
        window: WindowFunction::BlackmanHarris2,
    };

    let chunk_size = 1024;
    let mut resampler =
        Async::<f32>::new_sinc(ratio, MAX_RATIO, &params, chunk_size, 1, FixedAsync::Input)
            .map_err(|e| AudioError::resample(format!("resampler init failed: {e}")))?;

    let input = InterleavedSlice::new(&samples, 1, samples.len())
        .map_err(|e| AudioError::resample(format!("invalid mono audio: {e}")))?;
    let expected_len = (samples.len() as f64 * ratio).round() as usize;
    resampler
        .process_all(&input, samples.len(), None)
        .map(|output| {
            let mut samples = output.take_data();
            samples.truncate(expected_len);
            samples
        })
        .map_err(|e| AudioError::resample(format!("resample failed: {e}")))
}
