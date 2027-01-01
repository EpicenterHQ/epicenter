//! FonadaLabs Kapture: completed recordings go to the v3 multipart ASR API.
//! The key stays in the OS credential store and audio never crosses to the page.

use std::time::Duration;

use tauri::{AppHandle, Runtime};

use crate::{keys, servers::ServerError};

const ORIGIN: &str = "https://api.fonada.ai";
pub const ENDPOINT: &str = "https://api.fonada.ai/v3/asr/transcribe";
const SAMPLES_PER_CHUNK: usize = 60 * 16_000;
const MAX_RESPONSE: usize = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(120);

const LANGUAGES: &[&str] = &[
    "en", "hi", "ta", "te", "bn", "gu", "kn", "ml", "mr", "or", "pa",
];

const fn chunk_count(sample_count: usize) -> usize {
    sample_count.div_ceil(SAMPLES_PER_CHUNK)
}

pub async fn transcribe<R: Runtime>(
    app: AppHandle<R>,
    audio: Vec<u8>,
    language: Option<String>,
) -> Result<String, ServerError> {
    let language = language.unwrap_or_else(|| "en".into()).to_ascii_lowercase();
    if !LANGUAGES.contains(&language.as_str()) {
        return Err(ServerError::Rejected {
            status: 400,
            message: format!("FonadaLabs does not support {language:?} for transcription."),
        });
    }
    let key = tauri::async_runtime::spawn_blocking(move || keys::read(&app, ORIGIN))
        .await
        .map_err(|error| ServerError::KeyUnreadable {
            message: format!("Reading the FonadaLabs key stopped: {error}"),
        })?
        .map_err(|message| ServerError::KeyUnreadable { message })?
        .filter(|key| !key.trim().is_empty())
        .ok_or_else(|| ServerError::KeyUnreadable {
            message: "Add your FonadaLabs API key in Transcription settings.".into(),
        })?;
    let samples = tauri::async_runtime::spawn_blocking(move || {
        tauri_plugin_epicenter_transcription::audio::decode_to_pcm16k_mono(&audio)
    })
    .await
    .map_err(|error| ServerError::BadResponse {
        message: format!("Decoding the recording stopped: {error}"),
    })?
    .map_err(|error| ServerError::BadResponse {
        message: format!("The recording could not be decoded: {error}"),
    })?;
    if samples.is_empty() {
        return Ok(String::new());
    }

    let mut texts = Vec::new();
    let total = chunk_count(samples.len());
    for (index, chunk) in samples.chunks(SAMPLES_PER_CHUNK).enumerate() {
        // The free key permits ten requests per minute. Sequential one-minute
        // chunks stay below that rate even when the provider answers quickly.
        if index > 0 {
            tokio::time::sleep(Duration::from_secs(6)).await;
        }
        texts.push(transcribe_piece(&key, &language, chunk, index + 1, total).await?);
    }
    Ok(texts.join(" ").trim().to_string())
}

async fn transcribe_piece(
    key: &str,
    language: &str,
    samples: &[f32],
    index: usize,
    total: usize,
) -> Result<String, ServerError> {
    // A provider 502 can reflect processing duration even when the upload is
    // small. Retry the same bytes first, then divide only the failing piece.
    let mut pending = vec![samples];
    let mut texts = Vec::new();
    while let Some(piece) = pending.pop() {
        let audio = wav(piece);
        eprintln!(
            "FonadaLabs chunk {index}/{total}: {:.1}s, {} bytes",
            piece.len() as f64 / 16_000.0,
            audio.len()
        );
        match send_chunk(ENDPOINT, key, language, audio).await {
            Ok(text) => texts.push(text),
            Err(ServerError::Rejected { status: 502, .. }) if piece.len() > 15 * 16_000 => {
                let middle = piece.len() / 2;
                eprintln!("FonadaLabs chunk {index}/{total}: 502 after retries; splitting failed piece");
                pending.push(&piece[middle..]);
                pending.push(&piece[..middle]);
            }
            Err(error) => return Err(error),
        }
    }
    Ok(texts.join(" "))
}

/// A 16 kHz mono signed 16-bit WAV, including its 44-byte header.
fn wav(samples: &[f32]) -> Vec<u8> {
    let bytes = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + bytes).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&16_000u32.to_le_bytes());
    out.extend_from_slice(&32_000u32.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&bytes.to_le_bytes());
    for &sample in samples {
        let pcm = (sample.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
        out.extend_from_slice(&pcm.to_le_bytes());
    }
    out
}

async fn send_chunk(
    endpoint: &str,
    key: &str,
    language: &str,
    audio: Vec<u8>,
) -> Result<String, ServerError> {
    let client = crate::servers::shared_client(endpoint)?;
    for attempt in 0..3 {
        let file = reqwest::multipart::Part::bytes(audio.clone())
            .file_name("recording.wav")
            .mime_str("audio/wav")
            .map_err(|error| ServerError::BadResponse {
                message: format!("Could not prepare audio: {error}"),
            })?;
        let form = reqwest::multipart::Form::new()
            .text("language_id", language.to_string())
            .part("file", file);
        let mut response = client
            .post(endpoint)
            .bearer_auth(key)
            .timeout(TIMEOUT)
            .multipart(form)
            .send()
            .await
            .map_err(|error| ServerError::Unreachable {
                message: if error.is_timeout() {
                    "FonadaLabs did not answer in time.".into()
                } else {
                    format!("Could not reach FonadaLabs: {}", error.without_url())
                },
            })?;
        let status = response.status().as_u16();
        let retry_after = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok());
        let mut body = Vec::new();
        while let Some(part) = response
            .chunk()
            .await
            .map_err(|error| ServerError::Unreachable {
                message: format!(
                    "Could not read FonadaLabs response: {}",
                    error.without_url()
                ),
            })?
        {
            if body.len() + part.len() > MAX_RESPONSE {
                return Err(ServerError::BadResponse {
                    message: "FonadaLabs returned an oversized response.".into(),
                });
            }
            body.extend_from_slice(&part);
        }
        if (status == 429 || matches!(status, 502..=504)) && attempt < 2 {
            let body_retry_after = serde_json::from_slice::<serde_json::Value>(&body)
                .ok()
                .and_then(|value| value["detail"]["details"]["retry_after_seconds"].as_u64());
            let delay = retry_after
                .or(body_retry_after)
                .unwrap_or(2u64.pow(attempt + 1));
            tokio::time::sleep(Duration::from_secs(delay)).await;
            continue;
        }
        return answer(status, &body, key);
    }
    unreachable!()
}

fn answer(status: u16, body: &[u8], key: &str) -> Result<String, ServerError> {
    let json: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    if (200..300).contains(&status) {
        return json
            .get("text")
            .and_then(serde_json::Value::as_str)
            .map(|text| text.trim().to_string())
            .ok_or_else(|| ServerError::BadResponse {
                message: "FonadaLabs returned no transcript text.".into(),
            });
    }
    let detail = &json["detail"];
    let reason = detail
        .get("message")
        .and_then(serde_json::Value::as_str)
        .or_else(|| detail.as_str())
        .unwrap_or("The provider could not process this recording.")
        .replace(key, "[redacted]");
    if status == 401 || status == 403 {
        Err(ServerError::Unauthorized {
            status,
            code: detail
                .get("error")
                .and_then(serde_json::Value::as_str)
                .map(str::to_string),
            message: format!("FonadaLabs did not accept the API key: {reason}"),
        })
    } else {
        Err(ServerError::Rejected {
            status,
            message: format!("FonadaLabs answered {status}: {reason}"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    #[test]
    fn wav_has_the_expected_header_and_samples() {
        let audio = wav(&[0.0, 1.0, -1.0]);
        assert_eq!(audio.len(), 50);
        assert_eq!(&audio[..4], b"RIFF");
        assert_eq!(&audio[8..12], b"WAVE");
        assert_eq!(
            u32::from_le_bytes(audio[24..28].try_into().unwrap()),
            16_000
        );
        assert_eq!(&audio[44..46], &[0, 0]);
    }

    #[test]
    fn fifteen_minutes_stays_in_safe_upload_chunks() {
        let sample_count = 15 * 60 * 16_000;
        let samples = vec![0.0_f32; sample_count];
        let chunks: Vec<Vec<u8>> = samples
            .chunks(SAMPLES_PER_CHUNK)
            .map(wav)
            .collect();

        assert_eq!(chunk_count(sample_count), 15);
        assert_eq!(chunks.len(), 15);
        assert!(chunks.iter().all(|chunk| chunk.len() <= 2_000_000));
        assert_eq!(chunks[0].len(), 1_920_044);
        assert_eq!(chunks.last().unwrap().len(), 1_920_044);
        assert!(chunks.iter().all(|chunk| chunk.len() < 25_000_000));
    }

    #[test]
    fn partial_final_chunk_is_bounded_and_preserves_order() {
        let sample_count = SAMPLES_PER_CHUNK * 2 + 123;
        let samples: Vec<f32> = (0..sample_count).map(|n| n as f32).collect();
        let chunks: Vec<&[f32]> = samples.chunks(SAMPLES_PER_CHUNK).collect();

        assert_eq!(chunks.len(), 3);
        assert_eq!(chunks[0][0], 0.0);
        assert_eq!(chunks[1][0], SAMPLES_PER_CHUNK as f32);
        assert_eq!(chunks[2].len(), 123);
        assert!(chunks.iter().map(|chunk| wav(chunk).len()).all(|size| size < 25_000_000));
    }

    #[test]
    fn reads_success_and_provider_errors_without_echoing_the_key() {
        assert_eq!(
            answer(200, br#"{"text":" hello "}"#, "secret"),
            Ok("hello".into())
        );
        let error = answer(
            502,
            br#"{"detail":{"error":"upstream_unavailable","message":"secret failed"}}"#,
            "secret",
        )
        .unwrap_err();
        assert!(error.into_message().contains("[redacted] failed"));
    }

    #[test]
    fn sends_v3_multipart_with_language_and_wav() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!(
            "http://{}/v3/asr/transcribe",
            listener.local_addr().unwrap()
        );
        let (sender, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream);
            let mut headers = String::new();
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
                headers.push_str(&line);
                if line == "\r\n" {
                    break;
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            reader.get_mut().write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 16\r\nConnection: close\r\n\r\n{\"text\":\"heard\"}").unwrap();
            sender.send((headers, body)).unwrap();
        });
        let result =
            tauri::async_runtime::block_on(send_chunk(&endpoint, "test-key", "hi", wav(&[0.0])));
        assert_eq!(result, Ok("heard".into()));
        let (headers, body) = receiver.recv().unwrap();
        assert!(headers.starts_with("POST /v3/asr/transcribe HTTP/1.1\r\n"));
        assert!(headers
            .to_ascii_lowercase()
            .contains("authorization: bearer test-key"));
        let body = String::from_utf8_lossy(&body);
        assert!(body.contains("name=\"language_id\"\r\n\r\nhi"));
        assert!(body.contains("filename=\"recording.wav\""));
        assert!(body.contains("Content-Type: audio/wav"));
        assert!(!body.contains("name=\"model\""));
    }
}
