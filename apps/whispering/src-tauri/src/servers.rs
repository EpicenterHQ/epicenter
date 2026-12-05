//! Asks the person's OpenAI-compatible servers: `transcribe` sends a
//! recording's audio, or an audio file's, to `POST <base>/audio/transcriptions`,
//! with the dictionary's words as hints, and answers the server's text with
//! the dictionary's replacements applied (`dictionary.rs`). `chat` sends
//! text and instructions to `POST <base>/chat/completions`, for cleanup
//! (`cleanup.rs`).
//!
//! The requests are made here rather than in the page: the API key stays in
//! Rust (`keys.rs`), and the page's content security policy keeps allowing
//! no network origin.

use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Runtime};

use crate::{
    audio::{media_type, AudioSource},
    dictionary::{Dictionary, Transcript},
    files, keys,
};

/// How long a transcription request may take in all, as the request's own
/// timeout. One worker transcribes every recording in turn, so a server that
/// never answers holds the recordings after it this long and no longer.
pub const TIMEOUT: Duration = Duration::from_secs(2 * 60);
/// How long reaching the server may take.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// How much of a body that is not JSON an error quotes.
const EXCERPT: usize = 200;

/// Why a server gave no text. The page switches on `name`; `message`
/// says it for a person. No variant carries the API key.
#[derive(Debug, PartialEq, Serialize, specta::Type)]
#[serde(tag = "name")]
pub enum ServerError {
    /// The audio is not there to send, or its path is not absolute.
    NoAudio { message: String },
    /// The server refused the API key, or wanted one (401 or 403).
    Unauthorized { message: String },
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
            Self::NoAudio { message }
            | Self::Unauthorized { message }
            | Self::Rejected { message, .. }
            | Self::Unreachable { message }
            | Self::BadResponse { message }
            | Self::KeyUnreadable { message } => message,
        }
    }
}

/// The transcript of `source`, from the server at `base_url` with `model`.
/// The dictionary's words are sent as the request's `prompt`, words the
/// server should spell as written, and its replacements apply to the text
/// that comes back. The server's key, when one is kept, goes as a bearer
/// token. The worker calls it (`worker.rs`); the page never does.
pub async fn transcribe<R: Runtime>(
    app: AppHandle<R>,
    source: AudioSource,
    base_url: String,
    model: String,
    language: Option<String>,
) -> Result<Transcript, ServerError> {
    keys::origin(&base_url).map_err(|message| ServerError::Unreachable { message })?;
    let path = source
        .path(|| files::recordings_dir(&app))
        .map_err(|message| ServerError::NoAudio { message })?;
    let data = files::data_dir(&app).map_err(|message| ServerError::NoAudio { message })?;
    let endpoint = endpoint(&base_url);
    let reading = path.clone();
    let (audio, key, dictionary) = tauri::async_runtime::spawn_blocking(move || {
        let audio = source
            .read(&reading)
            .map_err(|message| ServerError::NoAudio { message })?;
        let key = keys::read(&app, &base_url)
            .map_err(|message| ServerError::KeyUnreadable { message })?;
        Ok((audio, key, Dictionary::read(&data)))
    })
    .await
    // The read stopped without finishing (it panicked); say so rather than
    // claim the audio is gone.
    .map_err(|error| ServerError::NoAudio {
        message: format!("Reading the audio stopped: {error}"),
    })??;
    let original = send(
        &endpoint,
        &model,
        dictionary.hint_prompt().as_deref(),
        language.as_deref(),
        key.as_deref(),
        audio,
        &path,
        TIMEOUT,
    )
    .await?;
    Ok(dictionary.transcript(original))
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

fn client(endpoint: &str, timeout: Duration) -> Result<reqwest::Client, ServerError> {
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
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls)
        .timeout(timeout)
        .connect_timeout(timeout.min(CONNECT_TIMEOUT))
        .build()
        .map_err(unreachable(endpoint))
}

/// Send `request` with `key`, when there is one, and read the answer's
/// status and body.
async fn post(
    endpoint: &str,
    request: reqwest::RequestBuilder,
    key: Option<&str>,
) -> Result<(u16, Vec<u8>), ServerError> {
    let request = match key {
        Some(key) => request.bearer_auth(key),
        None => request,
    };
    let response = request.send().await.map_err(unreachable(endpoint))?;
    let status = response.status().as_u16();
    let body = response.bytes().await.map_err(unreachable(endpoint))?;
    Ok((status, body.to_vec()))
}

/// Post `audio`, read from `path`, under its file name to `endpoint`, with `prompt` when given,
/// and read the answer, giving up after `timeout`.
#[allow(clippy::too_many_arguments)]
async fn send(
    endpoint: &str,
    model: &str,
    prompt: Option<&str>,
    language: Option<&str>,
    key: Option<&str>,
    audio: Vec<u8>,
    path: &std::path::Path,
    timeout: Duration,
) -> Result<String, ServerError> {
    let client = client(endpoint, timeout)?;
    let file = reqwest::multipart::Part::bytes(audio)
        .file_name(
            path.file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
        )
        .mime_str(media_type(path))
        .map_err(unreachable(endpoint))?;
    let mut form = reqwest::multipart::Form::new().text("model", model.to_string());
    if let Some(prompt) = prompt.filter(|prompt| !prompt.is_empty()) {
        form = form.text("prompt", prompt.to_string());
    }
    if let Some(language) = language.filter(|language| !language.is_empty()) {
        form = form.text("language", language.to_string());
    }
    let form = form.part("file", file);
    let (status, body) = post(endpoint, client.post(endpoint).multipart(form), key).await?;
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
    let client = client(endpoint, timeout)?;
    let request = serde_json::json!({
        "model": model,
        "temperature": 0,
        "messages": [
            { "role": "system", "content": instructions },
            { "role": "user", "content": text },
        ],
    });
    let request = client
        .post(endpoint)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(request.to_string());
    let (status, body) = post(endpoint, request, key).await?;
    answer(status, &body, chat_text)
}

/// The first choice's message in a chat answer.
fn chat_text(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    Some(
        value
            .pointer("/choices/0/message/content")?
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

    #[test]
    fn a_chat_that_does_not_answer_in_time_is_given_up_on() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = chat_endpoint(&format!("http://{}/v1", listener.local_addr().unwrap()));
        let answered = tauri::async_runtime::block_on(chat(
            &endpoint,
            "llama",
            "Clean this up.",
            "ship it tomorrow no friday",
            None,
            Duration::from_millis(50),
        ));
        assert_eq!(
            answered,
            Err(ServerError::Unreachable {
                message: format!("{endpoint} did not answer in time.")
            })
        );
    }

    /// The rule the worker leans on: a transcription server that accepts the
    /// request and never answers is given up on at the request's own timeout,
    /// so the recordings after it wait no longer than that.
    #[test]
    fn a_transcription_that_does_not_answer_in_time_is_given_up_on() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = endpoint(&format!("http://{}/v1", listener.local_addr().unwrap()));
        let started = std::time::Instant::now();
        let answered = tauri::async_runtime::block_on(send(
            &endpoint,
            "whisper-1",
            None,
            None,
            None,
            b"AUDIO".to_vec(),
            std::path::Path::new("/r/a.webm"),
            Duration::from_millis(100),
        ));
        assert_eq!(
            answered,
            Err(ServerError::Unreachable {
                message: format!("{endpoint} did not answer in time.")
            })
        );
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_refused_key_is_unauthorized() {
        let body =
            br#"{"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}"#;
        assert_eq!(
            answer_text(401, body),
            Err(ServerError::Unauthorized {
                message: "The server did not accept the API key: Incorrect API key provided"
                    .to_string()
            })
        );
        assert!(matches!(
            answer_text(403, b""),
            Err(ServerError::Unauthorized { .. })
        ));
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

    #[test]
    fn an_error_serializes_with_its_name() {
        let json = serde_json::to_value(ServerError::Rejected {
            status: 400,
            message: "m".to_string(),
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "name": "Rejected", "status": 400, "message": "m" })
        );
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
            std::path::Path::new("/r/a.webm"),
            TIMEOUT,
        ))
    }

    #[test]
    fn a_server_answers_text_for_a_multipart_post() {
        let (base, request) = serve_once("200 OK", r#"{"text":"Hello."}"#);
        assert_eq!(send_to(&base, Some("sk-test")), Ok("Hello.".to_string()));
        let request = request.recv().unwrap();
        assert!(
            request.starts_with("POST /v1/audio/transcriptions HTTP/1.1\r\n"),
            "{request}"
        );
        assert!(
            request.contains("authorization: Bearer sk-test\r\n"),
            "{request}"
        );
        assert!(
            request.contains("name=\"model\"\r\n\r\nwhisper-1\r\n"),
            "{request}"
        );
        assert!(
            request.contains(
                "name=\"file\"; filename=\"a.webm\"\r\nContent-Type: audio/webm\r\n\r\nAUDIO\r\n"
            ),
            "{request}"
        );
    }

    #[test]
    fn hints_go_as_the_prompt() {
        let (base, request) = serve_once("200 OK", r#"{"text":"Hi."}"#);
        let sent = tauri::async_runtime::block_on(send(
            &endpoint(&base),
            "whisper-1",
            Some("Epicenter, Whispering."),
            Some("fr"),
            None,
            b"AUDIO".to_vec(),
            std::path::Path::new("/r/a.webm"),
            TIMEOUT,
        ));
        assert_eq!(sent, Ok("Hi.".to_string()));
        let request = request.recv().unwrap();
        assert!(
            request.contains("name=\"prompt\"\r\n\r\nEpicenter, Whispering.\r\n"),
            "{request}"
        );
        assert!(
            request.contains("name=\"language\"\r\n\r\nfr\r\n"),
            "{request}"
        );
    }

    #[test]
    fn no_key_sends_no_authorization() {
        let (base, request) = serve_once("200 OK", r#"{"text":"Hi."}"#);
        assert_eq!(send_to(&base, None), Ok("Hi.".to_string()));
        assert!(!request
            .recv()
            .unwrap()
            .to_ascii_lowercase()
            .contains("authorization:"));
    }

    #[test]
    fn a_server_that_refuses_the_key_is_unauthorized() {
        let (base, _request) = serve_once(
            "401 Unauthorized",
            r#"{"error":{"message":"Incorrect API key provided"}}"#,
        );
        assert!(matches!(
            send_to(&base, Some("sk-wrong")),
            Err(ServerError::Unauthorized { .. })
        ));
    }

    #[test]
    fn a_server_error_body_is_quoted() {
        let (base, _request) = serve_once(
            "400 Bad Request",
            r#"{"error":{"message":"Invalid file format."}}"#,
        );
        assert_eq!(
            send_to(&base, None),
            Err(ServerError::Rejected {
                status: 400,
                message: "The server answered 400: Invalid file format.".to_string()
            })
        );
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
