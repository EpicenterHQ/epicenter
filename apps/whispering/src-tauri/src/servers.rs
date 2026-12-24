//! Asks the person's OpenAI-compatible servers: `transcribe` sends a
//! recording's audio and dictionary hints to `POST <base>/audio/transcriptions`.
//! `chat` sends
//! text and instructions to `POST <base>/chat/completions`, for cleanup
//! (`cleanup.rs`).
//!
//! The requests are made here rather than in the page: the API key stays in
//! Rust (`keys.rs`), and the page's content security policy keeps allowing
//! no network origin.

use std::sync::OnceLock;
use std::time::Duration;

use tauri::{AppHandle, Runtime};

use crate::keys;

/// How long a transcription request may take in all, as the request's own
/// timeout. One worker transcribes every recording in turn, so a server that
/// never answers holds the recordings after it this long and no longer.
pub const TIMEOUT: Duration = Duration::from_secs(2 * 60);
/// How long reaching the server may take.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// How much of a body that is not JSON an error quotes.
const EXCERPT: usize = 200;
/// Maximum serialized JSON request size for chat cleanup (matches Cloud's 32 KiB cap).
pub const CHAT_MAX_REQUEST: usize = 32 * 1024;
/// Maximum response body size read for a chat completion.
const CHAT_MAX_RESPONSE: usize = 256 * 1024;
/// Maximum response body size read for a transcription.
const TRANSCRIBE_MAX_RESPONSE: usize = 2 * 1024 * 1024;

/// Why a server gave no text; `into_message` says it for a person. No
/// variant carries the API key.
#[derive(Debug, PartialEq)]
pub enum ServerError {
    /// The server refused the API key or grant, or wanted one (401 or 403).
    Unauthorized {
        status: u16,
        code: Option<String>,
        message: String,
    },
    /// The server answered with another error status.
    Rejected { status: u16, message: String },
    /// The server could not be reached or did not answer in time.
    Unreachable { message: String },
    /// The server answered success without a `text`.
    BadResponse { message: String },
    /// The Keychain did not give up the key it keeps for the server.
    KeyUnreadable { message: String },
}

impl ServerError {
    /// What the error says, for a person.
    pub fn into_message(self) -> String {
        match self {
            Self::Unauthorized { message, .. }
            | Self::Rejected { message, .. }
            | Self::Unreachable { message }
            | Self::BadResponse { message }
            | Self::KeyUnreadable { message } => message,
        }
    }
}

/// Send only the recording and advisory hints. The worker owns replacements.
pub async fn transcribe<R: Runtime>(
    app: AppHandle<R>,
    audio: Vec<u8>,
    prompt: Option<String>,
    base_url: String,
    model: String,
    language: Option<String>,
) -> Result<String, ServerError> {
    keys::origin(&base_url).map_err(|message| ServerError::Unreachable { message })?;
    let endpoint = endpoint(&base_url);
    let key = tauri::async_runtime::spawn_blocking(move || keys::read(&app, &base_url))
        .await
        .map_err(|error| ServerError::KeyUnreadable {
            message: format!("Reading the key stopped: {error}"),
        })?
        .map_err(|message| ServerError::KeyUnreadable { message })?;
    send(
        &endpoint,
        &model,
        prompt.as_deref(),
        language.as_deref(),
        key.as_deref(),
        audio,
        TIMEOUT,
    )
    .await
}

/// Where a server at `base_url` takes audio.
fn endpoint(base_url: &str) -> String {
    format!("{}/audio/transcriptions", base_url.trim_end_matches('/'))
}

/// Where a server at `base_url` takes a chat request.
pub fn chat_endpoint(base_url: &str) -> String {
    format!("{}/chat/completions", base_url.trim_end_matches('/'))
}

/// The error for a request to `endpoint` that failed before an answer.
fn unreachable(endpoint: &str) -> impl Fn(reqwest::Error) -> ServerError + '_ {
    move |error| ServerError::Unreachable {
        message: if error.is_timeout() {
            format!("{endpoint} did not answer in time.")
        } else {
            format!("{endpoint} could not be reached: {}", error.without_url())
        },
    }
}

/// Shared HTTPS client with connection pooling + TLS session reuse and `redirect::Policy::none()`.
pub(crate) fn shared_client(endpoint: &str) -> Result<&'static reqwest::Client, ServerError> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            let tls = rustls::ClientConfig::builder_with_provider(
                rustls::crypto::ring::default_provider().into(),
            )
            .with_safe_default_protocol_versions()
            .map_err(|error| error.to_string())?
            .with_root_certificates(rustls::RootCertStore {
                roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
            })
            .with_no_client_auth();
            reqwest::Client::builder()
                .tls_backend_preconfigured(tls)
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(CONNECT_TIMEOUT)
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(|error| ServerError::Unreachable {
            message: format!("{endpoint} could not be reached: {error}"),
        })
}

/// Shared bounded JSON HTTP transport for `epicenter.rs` and `cloud_prefs.rs`.
/// Reuses the pooled TLS client, never follows redirects, and never sends Origin/Cookie.
pub(crate) async fn send_bounded(
    method: reqwest::Method,
    endpoint: &str,
    bearer: Option<&str>,
    json_body: Option<&serde_json::Value>,
    timeout: Duration,
    max_bytes: usize,
) -> Result<(u16, Vec<u8>), String> {
    let client = shared_client(endpoint).map_err(|e| e.into_message())?;
    let mut req = client.request(method, endpoint).timeout(timeout);
    if let Some(body) = json_body {
        req = req
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.to_string());
    }
    if let Some(token) = bearer {
        req = req.bearer_auth(token);
    }
    let mut response = req
        .send()
        .await
        .map_err(|e| format!("Could not reach Epicenter: {}", e.without_url()))?;
    let status = response.status().as_u16();
    let mut buf = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Could not read Epicenter reply: {}", e.without_url()))?
    {
        if buf.len() + chunk.len() > max_bytes {
            return Err("Epicenter returned an oversized response.".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok((status, buf))
}

pub(crate) fn client_builder(
    endpoint: &str,
    timeout: Duration,
) -> Result<reqwest::ClientBuilder, ServerError> {
    // Keep the WebPKI roots and ring provider used by reqwest 0.12.
    let tls = rustls::ClientConfig::builder_with_provider(
        rustls::crypto::ring::default_provider().into(),
    )
    .with_safe_default_protocol_versions()
    .map_err(|error| ServerError::Unreachable {
        message: format!("{endpoint} could not be reached: {error}"),
    })?
    .with_root_certificates(rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    })
    .with_no_client_auth();
    Ok(reqwest::Client::builder()
        .tls_backend_preconfigured(tls)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .connect_timeout(timeout.min(CONNECT_TIMEOUT)))
}

/// Send `request` with `key`, when there is one, and read up to `max_bytes`
/// of the answer's status and body. Never follows redirects.
async fn post(
    endpoint: &str,
    request: reqwest::RequestBuilder,
    key: Option<&str>,
    max_bytes: usize,
) -> Result<(u16, Vec<u8>), ServerError> {
    let request = match key {
        Some(key) => request.bearer_auth(key),
        None => request,
    };
    let mut response = request.send().await.map_err(unreachable(endpoint))?;
    let status = response.status().as_u16();
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(unreachable(endpoint))? {
        if body.len() + chunk.len() > max_bytes {
            return Err(ServerError::BadResponse {
                message: format!("{endpoint} answered with too much data."),
            });
        }
        body.extend_from_slice(&chunk);
    }
    Ok((status, body))
}

/// Use a fixed filename to keep the timestamp and recording id local.
async fn send(
    endpoint: &str,
    model: &str,
    prompt: Option<&str>,
    language: Option<&str>,
    key: Option<&str>,
    audio: Vec<u8>,
    timeout: Duration,
) -> Result<String, ServerError> {
    let client = shared_client(endpoint)?;
    let file = reqwest::multipart::Part::bytes(audio)
        .file_name("recording.webm")
        .mime_str("audio/webm")
        .map_err(unreachable(endpoint))?;
    let mut form = reqwest::multipart::Form::new().text("model", model.to_string());
    if let Some(prompt) = prompt.filter(|prompt| !prompt.is_empty()) {
        form = form.text("prompt", prompt.to_string());
    }
    if let Some(language) = language.filter(|language| !language.is_empty()) {
        form = form.text("language", language.to_string());
    }
    let form = form.part("file", file);
    let (status, body) = post(
        endpoint,
        client.post(endpoint).timeout(timeout).multipart(form),
        key,
        TRANSCRIBE_MAX_RESPONSE,
    )
    .await?;
    answer(status, &body, transcription_text)
}

/// The `text` of a transcription's answer.
fn transcription_text(body: &[u8]) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct Transcription {
        text: String,
    }
    serde_json::from_slice::<Transcription>(body)
        .ok()
        .map(|transcription| transcription.text)
}

/// The answer of the chat model `model` at `endpoint` to `instructions`
/// (the system message) and `text` (the user message), trimmed. The request
/// is given up after `timeout`: cleanup waits only so long before the
/// person gets the text without it.
pub async fn chat(
    endpoint: &str,
    model: &str,
    instructions: &str,
    text: &str,
    key: Option<&str>,
    timeout: Duration,
) -> Result<String, ServerError> {
    let client = shared_client(endpoint)?;
    let request = serde_json::json!({
        "model": model,
        "temperature": 0,
        "messages": [
            { "role": "system", "content": instructions },
            { "role": "user", "content": text },
        ],
    });
    let payload = request.to_string();
    if payload.len() > CHAT_MAX_REQUEST {
        return Err(ServerError::Rejected {
            status: 413,
            message: "The cleanup request is too large (exceeds 32 KiB).".to_string(),
        });
    }
    let request = client
        .post(endpoint)
        .timeout(timeout)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(payload);
    let (status, body) = post(endpoint, request, key, CHAT_MAX_RESPONSE).await?;
    answer(status, &body, chat_text)
}

/// The first choice's message in a chat answer, requiring a normal `stop`
/// finish reason and no refusal.
fn chat_text(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let choice = value.pointer("/choices/0")?;
    if choice
        .get("finish_reason")
        .and_then(serde_json::Value::as_str)
        != Some("stop")
    {
        return None;
    }
    if choice
        .pointer("/message/refusal")
        .is_some_and(|refusal| !refusal.is_null())
    {
        return None;
    }
    Some(
        choice
            .pointer("/message/content")?
            .as_str()?
            .to_string(),
    )
}

/// The text `read` finds in a server's answer, trimmed, or why it gave none.
fn answer(
    status: u16,
    body: &[u8],
    read: impl FnOnce(&[u8]) -> Option<String>,
) -> Result<String, ServerError> {
    match status {
        200..=299 => read(body)
            .map(|text| text.trim().to_string())
            .ok_or_else(|| ServerError::BadResponse {
                message: format!("The server's answer had no text: {}", excerpt(body)),
            }),
        401 | 403 => Err(ServerError::Unauthorized {
            status,
            code: server_code(body),
            message: match server_message(body) {
                Some(reason) => format!("The server did not accept the API key: {reason}"),
                None => format!("The server did not accept the API key ({status})."),
            },
        }),
        _ => Err(ServerError::Rejected {
            status,
            message: format!(
                "The server answered {status}: {}",
                server_message(body).unwrap_or_else(|| excerpt(body))
            ),
        }),
    }
}

/// Structured error code (`error.code`) when the server includes one.
fn server_code(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let code = value.pointer("/error/code")?.as_str()?.trim();
    (!code.is_empty()).then(|| code.to_string())
}

/// What an error body says: `error.message` in OpenAI's shape, a plain
/// `error` string, or `detail` as FastAPI servers send it.
fn server_message(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let said = value
        .pointer("/error/message")
        .or_else(|| value.get("error"))
        .or_else(|| value.get("detail"))?
        .as_str()?
        .trim();
    (!said.is_empty()).then(|| said.to_string())
}

/// The start of `body` as text, for an answer that is not JSON.
fn excerpt(body: &[u8]) -> String {
    let text = String::from_utf8_lossy(body);
    let text = text.trim();
    if text.is_empty() {
        return "no body".to_string();
    }
    match text.char_indices().nth(EXCERPT) {
        Some((end, _)) => format!("{}...", &text[..end]),
        None => text.to_string(),
    }
}

#[cfg(test)]
pub mod tests {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    use super::*;

    fn answer_text(status: u16, body: &[u8]) -> Result<String, ServerError> {
        answer(status, body, transcription_text)
    }

    #[test]
    fn the_endpoint_follows_the_base_url_with_or_without_a_slash() {
        assert_eq!(
            endpoint("https://api.openai.com/v1"),
            "https://api.openai.com/v1/audio/transcriptions"
        );
        assert_eq!(
            endpoint("http://localhost:8000/v1/"),
            "http://localhost:8000/v1/audio/transcriptions"
        );
    }

    #[test]
    fn success_answers_the_trimmed_text() {
        assert_eq!(
            answer_text(200, br#"{"text":" Hello there. "}"#),
            Ok("Hello there.".to_string())
        );
        assert!(matches!(
            answer_text(200, b"{}"),
            Err(ServerError::BadResponse { .. })
        ));
        assert!(matches!(
            answer_text(200, b"<html>"),
            Err(ServerError::BadResponse { .. })
        ));
        assert!(matches!(
            answer(200, b"{}", chat_text),
            Err(ServerError::BadResponse { .. })
        ));
    }

    /// The rule the worker leans on: a server that accepts the request and
    /// never answers is given up on at the request's own timeout, so the
    /// recordings after it wait no longer than that.
    #[test]
    fn a_server_that_does_not_answer_in_time_is_given_up_on() {
        for kind in ["chat", "transcription"] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}/v1", listener.local_addr().unwrap());
            let started = std::time::Instant::now();
            let (endpoint, answered) = if kind == "chat" {
                let endpoint = chat_endpoint(&base);
                let answered = tauri::async_runtime::block_on(chat(
                    &endpoint,
                    "llama",
                    "Clean this up.",
                    "ship it tomorrow no friday",
                    None,
                    Duration::from_millis(100),
                ));
                (endpoint, answered)
            } else {
                let endpoint = endpoint(&base);
                let answered = tauri::async_runtime::block_on(send(
                    &endpoint,
                    "whisper-1",
                    None,
                    None,
                    None,
                    b"AUDIO".to_vec(),
                    Duration::from_millis(100),
                ));
                (endpoint, answered)
            };
            assert_eq!(
                answered,
                Err(ServerError::Unreachable {
                    message: format!("{endpoint} did not answer in time.")
                }),
                "{kind}"
            );
            assert!(started.elapsed() < Duration::from_secs(5), "{kind}");
        }
    }

    #[test]
    fn a_refused_key_is_unauthorized() {
        let body =
            br#"{"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}"#;
        assert_eq!(
            answer_text(401, body),
            Err(ServerError::Unauthorized {
                status: 401,
                code: None,
                message: "The server did not accept the API key: Incorrect API key provided"
                    .to_string()
            })
        );
        let offer_changed =
            br#"{"error":{"code":"OfferChanged","message":"Re-approve to continue."}}"#;
        assert_eq!(
            answer_text(403, offer_changed),
            Err(ServerError::Unauthorized {
                status: 403,
                code: Some("OfferChanged".to_string()),
                message: "The server did not accept the API key: Re-approve to continue."
                    .to_string()
            })
        );
        assert!(matches!(
            answer_text(403, b""),
            Err(ServerError::Unauthorized { status: 403, .. })
        ));
    }

    #[test]
    fn chat_requires_normal_stop_and_no_refusal_and_caps_request_size() {
        assert_eq!(
            chat_text(br#"{"choices":[{"finish_reason":"stop","message":{"content":"Hi."}}]}"#),
            Some("Hi.".to_string())
        );
        assert_eq!(
            chat_text(br#"{"choices":[{"finish_reason":"length","message":{"content":"Cut"}}]}"#),
            None
        );
        assert_eq!(
            chat_text(br#"{"choices":[{"message":{"content":"No reason"}}]}"#),
            None
        );
        assert_eq!(
            chat_text(br#"{"choices":[{"finish_reason":"stop","message":{"content":"No","refusal":"policy"}}]}"#),
            None
        );
        let huge = "a".repeat(CHAT_MAX_REQUEST + 1);
        let err = tauri::async_runtime::block_on(chat(
            "http://127.0.0.1:1/v1/chat/completions",
            "default",
            "Clean",
            &huge,
            None,
            Duration::from_secs(1),
        ));
        assert!(matches!(err, Err(ServerError::Rejected { status: 413, .. })));
    }

    #[test]
    fn another_error_quotes_the_server() {
        assert_eq!(
            answer_text(400, br#"{"error":{"message":"Invalid file format."}}"#),
            Err(ServerError::Rejected {
                status: 400,
                message: "The server answered 400: Invalid file format.".to_string()
            })
        );
        assert_eq!(
            answer_text(422, br#"{"detail":"Model not found"}"#),
            Err(ServerError::Rejected {
                status: 422,
                message: "The server answered 422: Model not found".to_string()
            })
        );
        let Err(ServerError::Rejected { message, .. }) =
            answer_text(502, "x".repeat(500).as_bytes())
        else {
            panic!("a 502 is rejected");
        };
        assert_eq!(
            message,
            format!("The server answered 502: {}...", "x".repeat(EXCERPT))
        );
        assert!(matches!(
            answer_text(500, b""),
            Err(ServerError::Rejected { status: 500, .. })
        ));
    }

    /// A server on a local port that answers one request with `status` and
    /// `body`, and hands back the request it read.
    pub fn serve_once(
        status: &'static str,
        body: &'static str,
    ) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let (sent, received) = mpsc::channel();
        std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream);
            let mut head = String::new();
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
                head.push_str(&line);
                if line == "\r\n" {
                    break;
                }
            }
            let mut content = vec![0; length];
            reader.read_exact(&mut content).unwrap();
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            reader.get_mut().write_all(response.as_bytes()).unwrap();
            sent.send(head + &String::from_utf8_lossy(&content))
                .unwrap();
        });
        (base, received)
    }

    fn send_to(base: &str, key: Option<&str>) -> Result<String, ServerError> {
        tauri::async_runtime::block_on(send(
            &endpoint(base),
            "whisper-1",
            None,
            None,
            key,
            b"AUDIO".to_vec(),
            TIMEOUT,
        ))
    }

    /// A multipart POST of the model and the file, with the key, the hints
    /// and the language each sent only when there is one.
    #[test]
    fn a_server_answers_text_for_a_multipart_post() {
        for (row, key, prompt, language) in [
            (
                "everything set",
                Some("sk-test"),
                Some("Epicenter, Whispering."),
                Some("fr"),
            ),
            ("nothing set", None, None, None),
        ] {
            let (base, request) = serve_once("200 OK", r#"{"text":"Hello."}"#);
            let sent = tauri::async_runtime::block_on(send(
                &endpoint(&base),
                "whisper-1",
                prompt,
                language,
                key,
                b"AUDIO".to_vec(),
                TIMEOUT,
            ));
            assert_eq!(sent, Ok("Hello.".to_string()), "{row}");
            let request = request.recv().unwrap();
            assert!(
                request.starts_with("POST /v1/audio/transcriptions HTTP/1.1\r\n"),
                "{row}: {request}"
            );
            assert!(
                request.contains("name=\"model\"\r\n\r\nwhisper-1\r\n"),
                "{row}: {request}"
            );
            assert!(
                request.contains(
                    "name=\"file\"; filename=\"recording.webm\"\r\nContent-Type: audio/webm\r\n\r\nAUDIO\r\n"
                ),
                "{row}: {request}"
            );
            let has = |text: &str| request.to_ascii_lowercase().contains(text);
            assert_eq!(has("authorization:"), key.is_some(), "{row}: {request}");
            assert_eq!(has("name=\"prompt\""), prompt.is_some(), "{row}: {request}");
            assert_eq!(
                has("name=\"language\""),
                language.is_some(),
                "{row}: {request}"
            );
            if key.is_some() {
                assert!(
                    request.contains("authorization: Bearer sk-test\r\n"),
                    "{row}: {request}"
                );
                assert!(
                    request.contains("name=\"prompt\"\r\n\r\nEpicenter, Whispering.\r\n"),
                    "{row}: {request}"
                );
                assert!(
                    request.contains("name=\"language\"\r\n\r\nfr\r\n"),
                    "{row}: {request}"
                );
            }
        }
    }

    #[test]
    fn a_closed_port_is_unreachable() {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let refused = send_to(&format!("http://127.0.0.1:{port}/v1"), Some("sk-secret"));
        let Err(ServerError::Unreachable { message }) = refused else {
            panic!("{refused:?}");
        };
        assert!(!message.contains("sk-secret"), "{message}");
    }
}
