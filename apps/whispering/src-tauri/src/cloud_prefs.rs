//! Epicenter Cloud shared preferences (`dictionary` and `cleanup-prompt`) over
//! the plain CAS `/v1/records/preferences/*` HTTP protocol.
//!
//! Dictation reads only the local confirmed cache (`cloud-prefs.json`) with zero
//! network calls and works offline or with the WebView closed. Every write is
//! serialized through `EpicenterAuth::io_lock()`, gated by `prefs_generation`,
//! and verifies the active `account_id` + Keychain token before updating disk.

use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::epicenter::{self, Capability, EpicenterAuth, GrantState};
use crate::{files, servers};

/// Emitted whenever `cloud-prefs.json` changes on disk.
pub const CLOUD_PREFS_CHANGED: &str = "cloud-prefs-changed";

const FILE: &str = "cloud-prefs.json";
/// Matches `RECORD_LIMIT` in `scripts/cloud/src/library.ts`.
const MAX_RECORD_BYTES: usize = 256 * 1024;
/// JSON envelope overhead ceiling for a 256 KiB UTF-8 record.
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const PREFS_TIMEOUT: Duration = Duration::from_secs(15);

/// Last confirmed server state for Whispering's shared preferences.
/// `None` means the record is absent on the server (`404`); `Some("")` means
/// an existing empty record (`200 { source: "" }`). Never collapsed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CloudPrefs {
    pub account_id: String,
    pub dictionary: Option<String>,
    pub cleanup_prompt: Option<String>,
}

impl CloudPrefs {
    fn empty(account_id: String) -> Self {
        Self {
            account_id,
            dictionary: None,
            cleanup_prompt: None,
        }
    }

    fn set(&mut self, key: PrefKey, value: Option<String>) {
        match key {
            PrefKey::Dictionary => self.dictionary = value,
            PrefKey::CleanupPrompt => self.cleanup_prompt = value,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PrefKey {
    Dictionary,
    CleanupPrompt,
}

impl PrefKey {
    pub const fn api_key(self) -> &'static str {
        match self {
            Self::Dictionary => "dictionary",
            Self::CleanupPrompt => "cleanup-prompt",
        }
    }

    fn endpoint(self, origin: &str) -> String {
        format!("{origin}/v1/records/preferences/{}", self.api_key())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SaveOutcome {
    Saved {
        prefs: CloudPrefs,
    },
    Conflict {
        current: Option<String>,
        prefs: CloudPrefs,
    },
}

pub fn load(data: &Path) -> Result<Option<CloudPrefs>, String> {
    match std::fs::read(data.join(FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|_| {
            "Cannot read cached Epicenter preferences. Refresh to reload.".to_string()
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub fn save(data: &Path, prefs: &CloudPrefs) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(prefs).map_err(|e| e.to_string())?;
    files::replace(&data.join(FILE), &bytes).map_err(|e| e.to_string())
}

pub fn clear(data: &Path) -> Result<(), String> {
    match std::fs::remove_file(data.join(FILE)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

/// Active Cloud preferences for dictation: zero network, fail-safe on corrupt JSON
/// or account/grant mismatch so stale or broken cache never poisons dictation.
pub fn load_active(data: &Path) -> Option<CloudPrefs> {
    let meta = epicenter::load_metadata(data).ok().flatten()?;
    if meta.data.as_ref()?.state != GrantState::Active {
        return None;
    }
    let prefs = load(data).ok().flatten()?;
    (prefs.account_id == meta.account_id).then_some(prefs)
}

pub fn load_active_dictionary(data: &Path) -> Option<String> {
    load_active(data)?.dictionary
}

pub fn load_active_cleanup_prompt(data: &Path) -> Option<String> {
    load_active(data)?
        .cleanup_prompt
        .filter(|prompt| !prompt.trim().is_empty())
}

pub(crate) fn validate_record_text(text: &str) -> Result<(), String> {
    if text.len() > MAX_RECORD_BYTES {
        return Err("Preference exceeds the 256 KiB limit.".to_string());
    }
    if text.contains('\0') {
        return Err("Preference text cannot contain null bytes.".to_string());
    }
    Ok(())
}

#[derive(Debug)]
enum HttpError {
    Unauthorized,
    Other(String),
}

#[derive(Debug, PartialEq, Eq)]
enum CasOutcome {
    Written,
    Conflict(Option<String>),
}

#[derive(Debug, Deserialize)]
struct RecordReply {
    key: String,
    source: String,
}

#[derive(Debug, Deserialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[derive(Debug, Deserialize)]
struct ErrorBody {
    code: Option<String>,
    message: Option<String>,
}

async fn send_request(
    method: reqwest::Method,
    endpoint: &str,
    token: &str,
    body: Option<&serde_json::Value>,
) -> Result<(u16, Vec<u8>), HttpError> {
    servers::send_bounded(
        method,
        endpoint,
        Some(token),
        body,
        PREFS_TIMEOUT,
        MAX_RESPONSE_BYTES,
    )
    .await
    .map_err(HttpError::Other)
}

fn error_message(status: u16, body: &[u8]) -> String {
    serde_json::from_slice::<ErrorEnvelope>(body)
        .ok()
        .and_then(|e| e.error.message)
        .unwrap_or_else(|| format!("Epicenter returned {status}."))
}

fn is_scope_revoked(status: u16, body: &[u8]) -> bool {
    if status == 401 {
        return true;
    }
    if status == 403 {
        return serde_json::from_slice::<ErrorEnvelope>(body)
            .ok()
            .and_then(|e| e.error.code)
            .as_deref()
            == Some("InsufficientScope");
    }
    false
}

// Match Core stringify({ fields: {}, body }) exactly. Only canonical body-only
// records have a reversible source. Never strip unknown metadata or send it to AI.
fn encode_body(body: &str) -> String {
    if body.starts_with("---\n") || body.starts_with("---\r\n") || body.starts_with('\u{feff}') {
        format!("---\n---\n{body}")
    } else {
        body.to_owned()
    }
}

fn decode_body(source: String) -> Result<String, HttpError> {
    validate_record_text(&source).map_err(HttpError::Other)?;
    let body = source.strip_prefix("---\n---\n").unwrap_or(&source);
    if encode_body(body) != source {
        return Err(HttpError::Other("This preference has an unsupported Markdown header. Review the original before editing.".into()));
    }
    Ok(body.to_owned())
}

async fn fetch_record(
    origin: &str,
    token: &str,
    key: PrefKey,
) -> Result<Option<String>, HttpError> {
    let (status, body) =
        send_request(reqwest::Method::GET, &key.endpoint(origin), token, None).await?;
    match status {
        200 => {
            let reply: RecordReply = serde_json::from_slice(&body).map_err(|_| {
                HttpError::Other("Unexpected preference reply from Epicenter.".into())
            })?;
            if reply.key != key.api_key() {
                return Err(HttpError::Other(
                    "Unexpected preference key from Epicenter.".into(),
                ));
            }
            decode_body(reply.source).map(Some)
        }
        404 if serde_json::from_slice::<ErrorEnvelope>(&body)
            .is_ok_and(|env| env.error.code.as_deref() == Some("NotFound")) =>
        {
            Ok(None)
        }
        _ if is_scope_revoked(status, &body) => Err(HttpError::Unauthorized),
        _ => Err(HttpError::Other(error_message(status, &body))),
    }
}

fn conflict(body: &[u8]) -> Result<CasOutcome, HttpError> {
    let reply = serde_json::from_slice::<serde_json::Value>(body).unwrap_or_default();
    let error = &reply["error"];
    if error["code"] == "conflict" {
        match error.get("current") {
            Some(serde_json::Value::Null) => return Ok(CasOutcome::Conflict(None)),
            Some(serde_json::Value::String(source)) => {
                return Ok(CasOutcome::Conflict(Some(decode_body(source.clone())?)))
            }
            _ => {}
        }
    }
    Err(HttpError::Other(
        "Unconfirmed preference change. Refresh before saving.".into(),
    ))
}

async fn put_record(
    origin: &str,
    token: &str,
    key: PrefKey,
    base: Option<&str>,
    next: &str,
) -> Result<CasOutcome, HttpError> {
    let next = encode_body(next);
    let base = base.map(encode_body);
    validate_record_text(&next).map_err(HttpError::Other)?;
    let payload = serde_json::json!({ "base": base, "next": next });
    let (status, body) = send_request(
        reqwest::Method::PUT,
        &key.endpoint(origin),
        token,
        Some(&payload),
    )
    .await?;
    match status {
        200 | 201
            if serde_json::from_slice::<serde_json::Value>(&body)
                .is_ok_and(|v| v["ok"] == true) =>
        {
            Ok(CasOutcome::Written)
        }
        409 => conflict(&body),
        _ if is_scope_revoked(status, &body) => Err(HttpError::Unauthorized),
        _ => Err(HttpError::Other(error_message(status, &body))),
    }
}

async fn delete_record(
    origin: &str,
    token: &str,
    key: PrefKey,
    base: &str,
) -> Result<CasOutcome, HttpError> {
    let payload = serde_json::json!({ "base": encode_body(base) });
    let (status, body) = send_request(
        reqwest::Method::DELETE,
        &key.endpoint(origin),
        token,
        Some(&payload),
    )
    .await?;
    match status {
        204 => Ok(CasOutcome::Written),
        409 => conflict(&body),
        _ if is_scope_revoked(status, &body) => Err(HttpError::Unauthorized),
        _ => Err(HttpError::Other(error_message(status, &body))),
    }
}

// Never pair one account's metadata with another account's Keychain item.
// Keep this guard only while reading credentials, never during HTTP.
async fn credential_guard(
    auth: &EpicenterAuth,
    generation: u64,
) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
    let guard = auth.io_lock().lock().await;
    if auth.prefs_generation() != generation {
        return Err("Epicenter connection changed. Try again.".into());
    }
    Ok(guard)
}

async fn active_credentials<R: Runtime>(
    auth: &EpicenterAuth,
    generation: u64,
    app: &AppHandle<R>,
    data: &Path,
) -> Result<(String, String), String> {
    let _guard = credential_guard(auth, generation).await?;
    let app_io = app.clone();
    let data_io = data.to_path_buf();
    files::blocking(move || {
        let mut meta = epicenter::load_metadata(&data_io)?
            .ok_or_else(|| "Connect Epicenter shared preferences first.".to_string())?;
        let data_grant = meta
            .data
            .as_ref()
            .ok_or_else(|| "Connect Epicenter shared preferences first.".to_string())?;
        if data_grant.state != GrantState::Active {
            return Err("Epicenter shared preferences were disconnected. Reconnect first.".into());
        }
        let token = epicenter::data_key_locked(&app_io, &data_io, &mut meta)?.ok_or_else(|| {
            "Epicenter shared preferences key is missing. Reconnect first.".to_string()
        })?;
        Ok((meta.account_id, token))
    })
    .await
}

/// Commit a confirmed `CloudPrefs` update under `io_lock`, dropping the write if the
/// sync generation, active `account_id`, or Keychain token changed while the request was in flight.
async fn commit_if_current<R: Runtime>(
    app: &AppHandle<R>,
    auth: &EpicenterAuth,
    data: &Path,
    captured_gen: u64,
    account_id: &str,
    used_token: &str,
    updater: impl FnOnce(CloudPrefs) -> CloudPrefs + Send + 'static,
) -> Result<CloudPrefs, String> {
    let _guard = credential_guard(auth, captured_gen).await?;
    let app_io = app.clone();
    let data_io = data.to_path_buf();
    let expected_account = account_id.to_string();
    let expected_token = used_token.to_string();
    let written = files::blocking(move || -> Result<CloudPrefs, String> {
        let Some(mut meta) = epicenter::load_metadata(&data_io)? else {
            return Err("Epicenter connection changed while syncing.".to_string());
        };
        if meta.account_id != expected_account
            || meta
                .data
                .as_ref()
                .is_none_or(|grant| grant.state != GrantState::Active)
        {
            return Err("Epicenter connection changed while syncing.".to_string());
        }
        let current_token = epicenter::data_key_locked(&app_io, &data_io, &mut meta)?;
        if current_token.as_deref() != Some(expected_token.as_str()) {
            return Err("Epicenter connection changed while syncing.".to_string());
        }
        let existing = match load(&data_io) {
            Ok(Some(p)) if p.account_id == expected_account => p,
            _ => CloudPrefs::empty(expected_account),
        };
        let next = updater(existing);
        save(&data_io, &next)?;
        Ok(next)
    })
    .await?;
    let _ = app.emit(CLOUD_PREFS_CHANGED, ());
    Ok(written)
}

/// Zero-network local snapshot of cached Cloud preferences.
#[tauri::command]
#[specta::specta]
pub async fn cloud_prefs_snapshot<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<CloudPrefs>, String> {
    let data = files::data_dir(&app)?;
    files::blocking(move || {
        let Some(meta) = epicenter::load_metadata(&data)? else {
            return Ok(None);
        };
        if meta
            .data
            .as_ref()
            .is_none_or(|grant| grant.state != GrantState::Active)
        {
            return Ok(None);
        }
        match load(&data)? {
            Some(prefs) if prefs.account_id == meta.account_id => Ok(Some(prefs)),
            _ => Ok(None),
        }
    })
    .await
}

/// Fetch both `dictionary` and `cleanup-prompt` from Epicenter Cloud and update `cloud-prefs.json`.
#[tauri::command]
#[specta::specta]
pub async fn cloud_prefs_refresh<R: Runtime>(
    app: AppHandle<R>,
    auth: State<'_, EpicenterAuth>,
) -> Result<CloudPrefs, String> {
    refresh_inner(&app, auth.inner()).await
}

async fn refresh_inner<R: Runtime>(
    app: &AppHandle<R>,
    auth: &EpicenterAuth,
) -> Result<CloudPrefs, String> {
    // Serialize all Cloud preference network operations so a slow refresh
    // can never overtake a newer save and revert the local cache.
    let captured_gen = auth.prefs_generation();
    let _op_guard = auth.prefs_op_lock().lock().await;
    let data = files::data_dir(app)?;
    let (account_id, token) = active_credentials(auth, captured_gen, app, &data).await?;
    let origin = epicenter::cloud_origin();

    let (dict_res, prompt_res) = tokio::join!(
        fetch_record(&origin, &token, PrefKey::Dictionary),
        fetch_record(&origin, &token, PrefKey::CleanupPrompt),
    );

    let dictionary = match dict_res {
        Ok(val) => val,
        Err(HttpError::Unauthorized) => {
            epicenter::record_grant_failure_now(
                app.clone(),
                data,
                Capability::Data,
                token,
                GrantState::Revoked,
            )
            .await;
            return Err("Epicenter shared preferences were disconnected. Reconnect in Settings → Epicenter account.".into());
        }
        Err(HttpError::Other(msg)) => return Err(msg),
    };
    let cleanup_prompt = match prompt_res {
        Ok(val) => val,
        Err(HttpError::Unauthorized) => {
            epicenter::record_grant_failure_now(
                app.clone(),
                data,
                Capability::Data,
                token,
                GrantState::Revoked,
            )
            .await;
            return Err("Epicenter shared preferences were disconnected. Reconnect in Settings → Epicenter account.".into());
        }
        Err(HttpError::Other(msg)) => return Err(msg),
    };

    let acct = account_id.clone();
    let prefs = commit_if_current(
        app,
        auth,
        &data,
        captured_gen,
        &account_id,
        &token,
        move |_| CloudPrefs {
            account_id: acct,
            dictionary,
            cleanup_prompt,
        },
    )
    .await?;
    Ok(prefs)
}

/// Save (`next: Some(text)`) or delete (`next: None`) a single shared preference using CAS.
/// Requires `expected_account_id` so a stale UI editor can never submit an old account's
/// draft to a newly connected account.
#[tauri::command]
#[specta::specta]
pub async fn cloud_prefs_save<R: Runtime>(
    app: AppHandle<R>,
    auth: State<'_, EpicenterAuth>,
    expected_account_id: String,
    key: PrefKey,
    base: Option<String>,
    next: Option<String>,
) -> Result<SaveOutcome, String> {
    let captured_gen = auth.prefs_generation();
    let _op_guard = auth.prefs_op_lock().lock().await;
    let data = files::data_dir(&app)?;
    let (account_id, token) = active_credentials(&auth, captured_gen, &app, &data).await?;
    if account_id != expected_account_id {
        return Err("Epicenter account changed. Refresh before saving.".to_string());
    }
    let origin = epicenter::cloud_origin();

    let outcome = match (&base, &next) {
        (_, Some(text)) => put_record(&origin, &token, key, base.as_deref(), text).await,
        (None, None) => Ok(CasOutcome::Written),
        (Some(b), None) => delete_record(&origin, &token, key, b).await,
    };

    match outcome {
        Ok(CasOutcome::Written) => {
            let saved_value = next;
            let prefs = commit_if_current(
                &app,
                auth.inner(),
                &data,
                captured_gen,
                &account_id,
                &token,
                move |mut cur| {
                    cur.set(key, saved_value);
                    cur
                },
            )
            .await?;
            Ok(SaveOutcome::Saved { prefs })
        }
        Ok(CasOutcome::Conflict(current)) => {
            // Defensive: scripts/cloud/ returns 204 when deleting an already-absent record,
            // but if a server ever responds 409 { current: null } on DELETE, treat as converged.
            let converged_delete = next.is_none() && current.is_none();
            let current_for_commit = current.clone();
            let prefs = commit_if_current(
                &app,
                auth.inner(),
                &data,
                captured_gen,
                &account_id,
                &token,
                move |mut cur| {
                    cur.set(key, current_for_commit);
                    cur
                },
            )
            .await?;
            if converged_delete {
                Ok(SaveOutcome::Saved { prefs })
            } else {
                Ok(SaveOutcome::Conflict { current, prefs })
            }
        }
        Err(HttpError::Unauthorized) => {
            epicenter::record_grant_failure_now(
                app,
                data,
                Capability::Data,
                token,
                GrantState::Revoked,
            )
            .await;
            Err("Epicenter shared preferences were disconnected. Reconnect in Settings → Epicenter account.".into())
        }
        Err(HttpError::Other(msg)) => Err(msg),
    }
}

/// Fire-and-forget refresh used on startup and immediately after `Data` connects.
pub fn refresh_best_effort<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        let auth = app.state::<EpicenterAuth>().inner().clone();
        let _ = refresh_inner(&app, &auth).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::epicenter::{save_metadata, DataGrant, EpicenterMetadata};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn body_only_markdown_matches_the_published_sdk() {
        for (body, source) in [
            ("", ""),
            ("---", "---"),
            ("語\r\n", "語\r\n"),
            ("---\nexample", "---\n---\n---\nexample"),
            ("---\r\nexample", "---\n---\n---\r\nexample"),
            ("\u{feff}literal", "---\n---\n\u{feff}literal"),
        ] {
            assert_eq!(encode_body(body), source);
            assert_eq!(decode_body(source.into()).unwrap(), body);
        }
        for source in ["---\nname: 1\n---\nx", "---\n---\nx", "---\nunfinished"] {
            assert!(decode_body(source.into()).is_err());
        }
    }

    #[test]
    fn conflict_requires_explicit_current_and_decodes_the_body() {
        assert!(conflict(br#"{"error":{"code":"conflict"}}"#).is_err());
        assert_eq!(
            conflict(br#"{"error":{"code":"conflict","current":null}}"#).unwrap(),
            CasOutcome::Conflict(None)
        );
        assert_eq!(
            conflict(br#"{"error":{"code":"conflict","current":"---\n---\n---\nx"}}"#).unwrap(),
            CasOutcome::Conflict(Some("---\nx".into()))
        );
    }

    async fn serve_sequence(
        responses: Vec<(&'static str, String)>,
    ) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let handle = tokio::spawn(async move {
            let mut seen = Vec::new();
            for (status, body) in responses {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut raw = Vec::new();
                let mut chunk = [0u8; 4096];
                let mut content_length = 0usize;
                let mut header_end = None;
                loop {
                    let n = socket.read(&mut chunk).await.unwrap();
                    if n == 0 {
                        break;
                    }
                    raw.extend_from_slice(&chunk[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = Some(pos + 4);
                            let head = String::from_utf8_lossy(&raw[..pos]);
                            for line in head.lines() {
                                if let Some(val) =
                                    line.to_ascii_lowercase().strip_prefix("content-length:")
                                {
                                    content_length = val.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                    }
                    if let Some(end) = header_end {
                        if raw.len() >= end + content_length {
                            break;
                        }
                    }
                }
                seen.push(String::from_utf8_lossy(&raw).into_owned());
                let reply = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                socket.write_all(reply.as_bytes()).await.unwrap();
            }
            seen
        });
        (origin, handle)
    }

    #[tokio::test]
    async fn cas_get_put_delete_conflict_and_401_contract() {
        let (origin, server) = serve_sequence(vec![
            (
                "404 Not Found",
                r#"{"error":{"code":"NotFound","message":"Not found"}}"#.into(),
            ),
            (
                "200 OK",
                r#"{"key":"dictionary","source":""}"#.into(),
            ),
            ("201 Created", r#"{"ok":true}"#.into()),
            (
                "409 Conflict",
                r#"{"error":{"code":"conflict","current":"from other device","message":"Conflict"}}"#
                    .into(),
            ),
            (
                "409 Conflict",
                r#"{"error":{"code":"conflict","current":"rewritten elsewhere","message":"Conflict"}}"#
                    .into(),
            ),
            ("204 No Content", String::new()),
            (
                "401 Unauthorized",
                r#"{"error":{"code":"Unauthorized","message":"Invalid token"}}"#.into(),
            ),
            (
                "403 Forbidden",
                r#"{"error":{"code":"InsufficientScope","message":"Wrong capability"}}"#.into(),
            ),
        ])
        .await;

        // 404 -> None (distinct from Some(""))
        assert_eq!(
            fetch_record(&origin, "tok_1", PrefKey::Dictionary)
                .await
                .unwrap(),
            None
        );
        // 200 with empty source -> Some("")
        assert_eq!(
            fetch_record(&origin, "tok_1", PrefKey::Dictionary)
                .await
                .unwrap(),
            Some(String::new())
        );
        // PUT from base=None -> Written
        assert_eq!(
            put_record(&origin, "tok_1", PrefKey::Dictionary, None, "Epicenter")
                .await
                .unwrap(),
            CasOutcome::Written
        );
        // PUT 409 -> Conflict(Some(...))
        assert_eq!(
            put_record(
                &origin,
                "tok_1",
                PrefKey::CleanupPrompt,
                Some("old"),
                "mine"
            )
            .await
            .unwrap(),
            CasOutcome::Conflict(Some("from other device".into()))
        );
        // DELETE 409 when another device rewrote -> Conflict(Some(...))
        assert_eq!(
            delete_record(&origin, "tok_1", PrefKey::CleanupPrompt, "old")
                .await
                .unwrap(),
            CasOutcome::Conflict(Some("rewritten elsewhere".into()))
        );
        // DELETE 204 -> Written (also returned idempotently if already absent)
        assert_eq!(
            delete_record(&origin, "tok_1", PrefKey::CleanupPrompt, "current")
                .await
                .unwrap(),
            CasOutcome::Written
        );
        // 401 -> HttpError::Unauthorized
        assert!(matches!(
            fetch_record(&origin, "tok_1", PrefKey::Dictionary).await,
            Err(HttpError::Unauthorized)
        ));
        // 403 InsufficientScope -> HttpError::Unauthorized
        assert!(matches!(
            fetch_record(&origin, "tok_1", PrefKey::Dictionary).await,
            Err(HttpError::Unauthorized)
        ));

        let requests = server.await.unwrap();
        assert_eq!(requests.len(), 8);
        for req in &requests {
            let lower = req.to_ascii_lowercase();
            assert!(!lower.contains("\r\norigin:"), "must never send Origin");
            assert!(!lower.contains("\r\ncookie:"), "must never send Cookie");
            assert!(lower.contains("authorization: bearer tok_1"));
        }
        assert!(requests[2].starts_with("PUT /v1/records/preferences/dictionary "));
        assert!(requests[2].contains(r#""base":null"#));
        assert!(requests[5].starts_with("DELETE /v1/records/preferences/cleanup-prompt "));
        assert!(requests[5].contains(r#""base":"current""#));
    }

    #[tokio::test]
    async fn queued_requests_cannot_use_a_reconnected_account() {
        let auth = EpicenterAuth::new();
        let before = auth.prefs_generation();
        let changing = auth.io_lock().lock().await;
        let read = credential_guard(&auth, before);
        tokio::pin!(read);
        tokio::select! {
            biased;
            _ = &mut read => panic!("credential read raced a Keychain change"),
            _ = tokio::task::yield_now() => {}
        }
        auth.bump_prefs_generation();
        drop(changing);
        assert!(read.await.is_err());
        assert!(credential_guard(&auth, auth.prefs_generation())
            .await
            .is_ok());
    }

    #[test]
    fn local_validation_rejects_null_bytes_and_oversized_records() {
        assert!(validate_record_text("valid\n---frontmatter-like").is_ok());
        assert!(validate_record_text("bad\0byte").is_err());
        assert!(validate_record_text(&"a".repeat(MAX_RECORD_BYTES)).is_ok());
        assert!(validate_record_text(&"a".repeat(MAX_RECORD_BYTES + 1)).is_err());
    }

    #[test]
    fn missing_data_key_retires_cached_preferences_but_read_errors_do_not() {
        let dir = tempfile::tempdir().unwrap();
        let mut meta = EpicenterMetadata {
            account_id: "acct_a".into(),
            label: "Mac".into(),
            intelligence: None,
            data: Some(DataGrant {
                grant_id: "gr_1".into(),
                capability: "data:preferences".into(),
                state: GrantState::Active,
            }),
        };
        save_metadata(dir.path(), Some(&meta)).unwrap();

        let prefs = CloudPrefs {
            account_id: "acct_a".into(),
            dictionary: Some("Epicenter\nwhisper ring -> Whispering".into()),
            cleanup_prompt: Some("Be concise.".into()),
        };
        save(dir.path(), &prefs).unwrap();
        let auth = EpicenterAuth::new();
        let generation = auth.prefs_generation();
        let mut check = |key| epicenter::reconcile_data_key(dir.path(), &mut meta, key, &auth);
        assert!(check(Err("locked".into())).is_err());
        assert_eq!(
            check(Ok(Some("valid".into()))).unwrap().as_deref(),
            Some("valid")
        );
        assert!(load_active(dir.path()).is_some());
        assert_eq!(auth.prefs_generation(), generation);
        assert_eq!(check(Ok(None)).unwrap(), None);
        assert!(!epicenter::is_data_active(dir.path()));
        assert!(load(dir.path()).unwrap().is_none());
        assert_ne!(auth.prefs_generation(), generation);
        save(dir.path(), &prefs).unwrap();
        assert!(load_active_dictionary(dir.path()).is_none());
        assert!(load_active_cleanup_prompt(dir.path()).is_none());
    }

    #[test]
    fn load_active_enforces_account_match_grant_state_and_corrupt_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let meta = EpicenterMetadata {
            account_id: "acct_a".into(),
            label: "Mac".into(),
            intelligence: None,
            data: Some(DataGrant {
                grant_id: "gr_1".into(),
                capability: "data:preferences".into(),
                state: GrantState::Active,
            }),
        };
        save_metadata(dir.path(), Some(&meta)).unwrap();

        let prefs = CloudPrefs {
            account_id: "acct_a".into(),
            dictionary: Some("Epicenter\nwhisper ring -> Whispering".into()),
            cleanup_prompt: Some("Be concise.".into()),
        };
        save(dir.path(), &prefs).unwrap();
        assert_eq!(
            load_active_dictionary(dir.path()).as_deref(),
            Some("Epicenter\nwhisper ring -> Whispering")
        );
        assert_eq!(
            load_active_cleanup_prompt(dir.path()).as_deref(),
            Some("Be concise.")
        );

        // Blank/whitespace cleanup_prompt falls back to None (so DEFAULT_PROMPT stays active)
        save(
            dir.path(),
            &CloudPrefs {
                cleanup_prompt: Some("   \n\t ".into()),
                ..prefs.clone()
            },
        )
        .unwrap();
        assert_eq!(load_active_cleanup_prompt(dir.path()), None);

        // Wrong account in cloud-prefs.json -> ignored
        save(
            dir.path(),
            &CloudPrefs {
                account_id: "acct_b".into(),
                ..prefs.clone()
            },
        )
        .unwrap();
        assert_eq!(load_active(dir.path()), None);

        // Restore matching prefs, then revoke grant -> ignored immediately
        save(dir.path(), &prefs).unwrap();
        let mut revoked = meta;
        revoked.data.as_mut().unwrap().state = GrantState::Revoked;
        save_metadata(dir.path(), Some(&revoked)).unwrap();
        assert_eq!(load_active(dir.path()), None);

        // Corrupt JSON -> load() returns Err for UI, load_active() safely returns None
        revoked.data.as_mut().unwrap().state = GrantState::Active;
        save_metadata(dir.path(), Some(&revoked)).unwrap();
        std::fs::write(dir.path().join(FILE), b"{not valid json").unwrap();
        assert!(load(dir.path()).is_err());
        assert_eq!(load_active(dir.path()), None);
    }
}
