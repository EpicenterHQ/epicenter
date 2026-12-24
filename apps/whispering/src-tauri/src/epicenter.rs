//! Epicenter Cloud native authorization and non-secret metadata for Whispering.
//!
//! Rust owns the entire device-code flow, OS Keychain storage, and token
//! revocation for both capabilities (`Intelligence` and `Data`). The WebView
//! sees only the human verification code, connection status, and non-secret
//! grant metadata (`epicenter.json`)—never a secret.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_opener::OpenerExt;

use crate::{cloud_prefs, files, keys, servers};

/// Default Epicenter Cloud origin (overridable via `EPICENTER_CLOUD_URL` for local dev/testing).
pub const DEFAULT_CLOUD_ORIGIN: &str = "https://auth.epicenter.so";
/// Emitted to windows whenever Epicenter connection or device-flow state changes.
pub const EPICENTER_AUTH_CHANGED: &str = "epicenter-auth-changed";

const CLIENT_ID: &str = "whispering";
const DEVICE_GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";
const METADATA_FILE: &str = "epicenter.json";
const MAX_AUTH_RESPONSE: usize = 64 * 1024;
const AUTH_TIMEOUT: Duration = Duration::from_secs(15);
const REVOKE_TIMEOUT: Duration = Duration::from_secs(5);

/// Independent Epicenter Cloud capabilities Whispering can request.
/// Each gets its own OS Keychain secret and can be connected or revoked on its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Capability {
    Intelligence,
    Data,
}

impl Capability {
    pub const fn scope(self) -> &'static str {
        match self {
            Self::Intelligence => "intelligence",
            Self::Data => "data:preferences",
        }
    }

    /// Fixed Keychain account name (never collides with custom server URLs).
    pub const fn keychain_key(self) -> &'static str {
        match self {
            Self::Intelligence => "epicenter:intelligence",
            Self::Data => "epicenter:data",
        }
    }

    pub fn matches_returned_capability(self, returned: &str) -> bool {
        match self {
            Self::Intelligence => {
                returned.strip_prefix("intelligence:").is_some_and(|hash| {
                    hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
                })
            }
            Self::Data => {
                returned == "records:preferences"
                    || returned == "data:preferences"
            }
        }
    }
}

/// Trusted Epicenter Cloud origin. Only debug/test builds allow overriding via `EPICENTER_CLOUD_URL`.
pub fn cloud_origin() -> String {
    #[cfg(any(debug_assertions, test))]
    if let Ok(raw) = std::env::var("EPICENTER_CLOUD_URL") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            if let Ok(origin) = keys::origin(trimmed) {
                return origin;
            }
        }
    }
    DEFAULT_CLOUD_ORIGIN.to_string()
}

pub fn chat_endpoint() -> String {
    format!("{}/v1/chat/completions", cloud_origin())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GrantState {
    Active,
    Revoked,
    OfferChanged,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IntelligenceGrant {
    pub grant_id: String,
    pub capability: String,
    pub provider: String,
    pub model: String,
    pub daily_limit: u32,
    pub state: GrantState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataGrant {
    pub grant_id: String,
    pub capability: String,
    pub state: GrantState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EpicenterMetadata {
    pub account_id: String,
    pub label: String,
    pub intelligence: Option<IntelligenceGrant>,
    #[serde(default)]
    pub data: Option<DataGrant>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AuthFlowState {
    Idle,
    Pending {
        capability: Option<Capability>,
        user_code: String,
        verification_uri: String,
        expires_at_ms: i64,
    },
    Failed {
        capability: Option<Capability>,
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EpicenterStatus {
    pub metadata: Option<EpicenterMetadata>,
    pub flow: AuthFlowState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DisconnectResult {
    pub server_revoked: bool,
}

/// Managed controller owning:
/// - the active device-code poll task (at most one at a time)
/// - one async `io_lock` serializing Keychain, `epicenter.json`, and `cloud-prefs.json` writes
/// - one async `prefs_op_lock` serializing Cloud preference network operations (prevents stale refresh overtaking save)
/// - a monotonic `prefs_generation` counter that drops stale in-flight preference sync replies
/// - `429` daily-limit UTC-day backoff
#[derive(Clone)]
pub struct EpicenterAuth {
    inner: Arc<Mutex<AuthInner>>,
    io_lock: Arc<tokio::sync::Mutex<()>>,
    prefs_op_lock: Arc<tokio::sync::Mutex<()>>,
    prefs_generation: Arc<AtomicU64>,
    intelligence_limit_utc_day: Arc<Mutex<Option<u64>>>,
}

struct AuthInner {
    generation: u64,
    cancel: Option<tokio::sync::oneshot::Sender<()>>,
    flow: AuthFlowState,
}

impl Default for AuthInner {
    fn default() -> Self {
        Self {
            generation: 0,
            cancel: None,
            flow: AuthFlowState::Idle,
        }
    }
}

impl Default for EpicenterAuth {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(AuthInner::default())),
            io_lock: Arc::new(tokio::sync::Mutex::new(())),
            prefs_op_lock: Arc::new(tokio::sync::Mutex::new(())),
            prefs_generation: Arc::new(AtomicU64::new(0)),
            intelligence_limit_utc_day: Arc::new(Mutex::new(None)),
        }
    }
}

fn current_utc_day() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() / 86_400)
        .unwrap_or(0)
}

impl EpicenterAuth {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn io_lock(&self) -> &Arc<tokio::sync::Mutex<()>> {
        &self.io_lock
    }

    pub fn prefs_op_lock(&self) -> &Arc<tokio::sync::Mutex<()>> {
        &self.prefs_op_lock
    }

    pub fn prefs_generation(&self) -> u64 {
        self.prefs_generation.load(Ordering::SeqCst)
    }

    pub fn bump_prefs_generation(&self) -> u64 {
        self.prefs_generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn is_intelligence_rate_limited_today(&self) -> bool {
        *self.intelligence_limit_utc_day.lock().unwrap() == Some(current_utc_day())
    }

    pub fn flow_generation(&self) -> u64 {
        self.inner.lock().unwrap().generation
    }

    pub fn mark_intelligence_rate_limited_today(&self, generation: u64) {
        let mut limit = self.intelligence_limit_utc_day.lock().unwrap();
        if self.is_current(generation) {
            *limit = Some(current_utc_day());
        }
    }

    pub fn clear_intelligence_rate_limit(&self) {
        *self.intelligence_limit_utc_day.lock().unwrap() = None;
    }

    fn reserve(&self) -> u64 {
        let mut inner = self.inner.lock().unwrap();
        if let Some(prev) = inner.cancel.take() {
            let _ = prev.send(());
        }
        inner.generation += 1;
        inner.generation
    }

    fn attach_pending(
        &self,
        generation: u64,
        flow: AuthFlowState,
    ) -> Option<tokio::sync::oneshot::Receiver<()>> {
        let mut inner = self.inner.lock().unwrap();
        if inner.generation != generation {
            return None;
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        inner.cancel = Some(tx);
        inner.flow = flow;
        Some(rx)
    }

    fn cancel_flow(&self) -> u64 {
        let mut inner = self.inner.lock().unwrap();
        if let Some(prev) = inner.cancel.take() {
            let _ = prev.send(());
        }
        inner.generation += 1;
        inner.flow = AuthFlowState::Idle;
        inner.generation
    }

    fn is_current(&self, generation: u64) -> bool {
        self.inner.lock().unwrap().generation == generation
    }

    fn finish_if_current(&self, generation: u64, next: AuthFlowState) -> bool {
        let mut inner = self.inner.lock().unwrap();
        if inner.generation != generation {
            return false;
        }
        inner.cancel = None;
        inner.flow = next;
        true
    }

    fn flow(&self) -> AuthFlowState {
        self.inner.lock().unwrap().flow.clone()
    }
}

pub fn load_metadata(data: &Path) -> Result<Option<EpicenterMetadata>, String> {
    match std::fs::read(data.join(METADATA_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| "Cannot read saved Epicenter connection metadata.".to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub fn save_metadata(data: &Path, metadata: Option<&EpicenterMetadata>) -> Result<(), String> {
    let path = data.join(METADATA_FILE);
    match metadata {
        Some(meta) => {
            let bytes = serde_json::to_vec_pretty(meta).map_err(|e| e.to_string())?;
            files::replace(&path, &bytes).map_err(|e| e.to_string())
        }
        None => match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        },
    }
}

/// Called only under io_lock. A missing item is definitive. A Keychain
/// error (for example a locked device) must leave the offline cache intact.
pub(crate) fn reconcile_data_key(
    data: &Path,
    meta: &mut EpicenterMetadata,
    key: Result<Option<String>, String>,
    auth: &EpicenterAuth,
) -> Result<Option<String>, String> {
    let token = key?;
    if token.is_none() {
        if let Some(grant) = meta.data.as_mut().filter(|g| g.state == GrantState::Active) {
            grant.state = GrantState::Revoked;
            save_metadata(data, Some(meta))?;
            auth.bump_prefs_generation();
            cloud_prefs::clear(data)?;
        }
    }
    Ok(token)
}

pub(crate) fn data_key_locked<R: Runtime>(
    app: &AppHandle<R>,
    data: &Path,
    meta: &mut EpicenterMetadata,
) -> Result<Option<String>, String> {
    if meta.data.as_ref().is_none_or(|g| g.state != GrantState::Active) {
        return Ok(None);
    }
    let token = reconcile_data_key(
        data,
        meta,
        keys::read_named(app, Capability::Data.keychain_key()),
        &app.state::<EpicenterAuth>(),
    )?;
    if token.is_none() {
        let _ = app.emit(cloud_prefs::CLOUD_PREFS_CHANGED, ());
        let _ = app.emit(EPICENTER_AUTH_CHANGED, ());
    }
    Ok(token)
}

/// True when Epicenter Intelligence is actively connected in `epicenter.json`.
/// Mandatory prerequisite before sending any transcript (blocks sends even if a
/// Keychain entry failed to delete locally).
pub fn is_intelligence_active(data: &Path) -> bool {
    load_metadata(data)
        .ok()
        .flatten()
        .and_then(|meta| meta.intelligence)
        .is_some_and(|grant| grant.state == GrantState::Active)
}

/// True when Epicenter Cloud Data is actively connected for this device.
pub fn is_data_active(data: &Path) -> bool {
    load_metadata(data)
        .ok()
        .flatten()
        .and_then(|meta| meta.data)
        .is_some_and(|grant| grant.state == GrantState::Active)
}

// The caller holds io_lock across both writes and cancellation. Never remove
// the previous credential before its replacement metadata is durable.
fn install_credential(
    previous: Option<&str>,
    secret: &str,
    write: impl Fn(Option<&str>) -> Result<(), String>,
    publish: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    write(Some(secret))?;
    if let Err(error) = publish() {
        write(previous).map_err(|_| "Could not restore the previous credential. Reconnect Epicenter.".to_string())?;
        return Err(error);
    }
    Ok(())
}

/// Merge a newly approved token into existing metadata, enforcing the single-account invariant.
// Each write encloses the next, so a later failure restores all earlier keys.
fn install_all(
    permissions: &[Capability],
    grants: &[TokenReply],
    previous: &[Option<String>],
    write: &impl Fn(&str, Option<&str>) -> Result<(), String>,
    publish: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let Some(first) = permissions.first() else { return publish() };
    install_credential(previous[0].as_deref(), &grants[0].access_token,
        |value| write(first.keychain_key(), value),
        || install_all(&permissions[1..], &grants[1..], &previous[1..], write, publish))
}

// Validate every grant before touching either key. A partial approval is valid.
fn merge_connection(
    mut metadata: Option<EpicenterMetadata>,
    requested: Option<Capability>,
    grants: &[TokenReply],
    label: &str,
) -> Result<(EpicenterMetadata, bool, Vec<Capability>), String> {
    let mut permissions = Vec::new();
    let mut stale = false;
    let invalid = "Unexpected Epicenter permissions. Reconnect to review access.";
    for (index, grant) in grants.iter().enumerate() {
        let cap = [Capability::Intelligence, Capability::Data].into_iter()
            .find(|cap| cap.matches_returned_capability(&grant.capability)).ok_or(invalid)?;
        if requested.is_some_and(|c| c != cap) || permissions.contains(&cap)
            || grant.access_token.is_empty() || grant.account_id.is_empty()
            || grants[..index].iter().any(|other| other.grant_id == grant.grant_id
                || other.access_token == grant.access_token || other.account_id != grant.account_id)
        {
            return Err(invalid.into());
        }
        let (next, replaced) = merge_approved_metadata(metadata, cap, grant, label)?;
        metadata = Some(next);
        stale |= replaced;
        permissions.push(cap);
    }
    if permissions.is_empty() { return Err(invalid.into()); }
    Ok((metadata.ok_or(invalid)?, stale, permissions))
}

/// Returns `Ok((merged, replaced_stale_account))` or `Err(reason)` if another active capability
/// is already connected to a different account.
fn merge_approved_metadata(
    existing: Option<EpicenterMetadata>,
    capability: Capability,
    reply: &TokenReply,
    fallback_label: &str,
) -> Result<(EpicenterMetadata, bool), String> {
    if reply.app != "app:whispering" || reply.token_type != "Bearer"
        || reply.grant_id.is_empty() || !capability.matches_returned_capability(&reply.capability)
    {
        return Err("Unexpected Epicenter approval. Reconnect to review access.".into());
    }
    let mut replaced_stale_account = false;
    let base = match existing {
        Some(meta) if meta.account_id == reply.account_id => meta,
        Some(meta) => {
            if meta.intelligence.as_ref().is_some_and(|g| g.state != GrantState::Revoked)
                || meta.data.as_ref().is_some_and(|g| g.state != GrantState::Revoked)
            {
                return Err(
                    "This device is connected to a different Epicenter account. Disconnect it first."
                        .to_string(),
                );
            }
            replaced_stale_account = true;
            EpicenterMetadata {
                account_id: reply.account_id.clone(),
                label: reply
                    .label
                    .clone()
                    .unwrap_or_else(|| fallback_label.to_string()),
                intelligence: None,
                data: None,
            }
        }
        None => EpicenterMetadata {
            account_id: reply.account_id.clone(),
            label: reply
                .label
                .clone()
                .unwrap_or_else(|| fallback_label.to_string()),
            intelligence: None,
            data: None,
        },
    };

    let mut merged = base;
    if let Some(label) = &reply.label {
        merged.label = label.clone();
    }
    match capability {
        Capability::Intelligence => {
            let info = reply.intelligence.as_ref()
                .filter(|i| !i.provider.trim().is_empty() && !i.model.trim().is_empty() && i.daily_limit > 0)
                .ok_or("Epicenter did not confirm the approved Intelligence offer.")?;
            merged.intelligence = Some(IntelligenceGrant {
                grant_id: reply.grant_id.clone(),
                capability: reply.capability.clone(),
                provider: info.provider.clone(),
                model: info.model.clone(),
                daily_limit: info.daily_limit,
                state: GrantState::Active,
            });
        }
        Capability::Data => {
            merged.data = Some(DataGrant {
                grant_id: reply.grant_id.clone(),
                capability: reply.capability.clone(),
                state: GrantState::Active,
            });
        }
    }
    Ok((merged, replaced_stale_account))
}

/// Async version: awaits `io_lock`, updates Keychain + metadata + `cloud-prefs.json`,
/// bumps `prefs_generation` *while holding `io_lock`*, and emits UI events before returning.
pub async fn record_grant_failure_now<R: Runtime>(
    app: AppHandle<R>,
    data: std::path::PathBuf,
    capability: Capability,
    failed_token: String,
    next_state: GrantState,
) {
    let auth = app.state::<EpicenterAuth>().inner().clone();
    let changed = {
        let _guard = auth.io_lock().lock().await;
        let app_io = app.clone();
        let data_io = data.clone();
        let changed = files::blocking(move || -> Result<bool, String> {
            let current = keys::read_named(&app_io, capability.keychain_key())
                .ok()
                .flatten();
            if current.as_deref() != Some(failed_token.as_str()) {
                return Ok(false);
            }
            if next_state == GrantState::Revoked {
                let _ = keys::delete_named(&app_io, capability.keychain_key());
            }
            if let Ok(Some(mut meta)) = load_metadata(&data_io) {
                let updated = match capability {
                    Capability::Intelligence => meta.intelligence.as_mut().is_some_and(|grant| {
                        let diff = grant.state != next_state;
                        grant.state = next_state;
                        diff
                    }),
                    Capability::Data => meta.data.as_mut().is_some_and(|grant| {
                        let diff = grant.state != next_state;
                        grant.state = next_state;
                        diff
                    }),
                };
                if updated {
                    let _ = save_metadata(&data_io, Some(&meta));
                }
            }
            if capability == Capability::Data && next_state == GrantState::Revoked {
                let _ = cloud_prefs::clear(&data_io);
            }
            Ok(true)
        })
        .await
        .unwrap_or(false);

        if changed && capability == Capability::Data && next_state == GrantState::Revoked {
            auth.bump_prefs_generation();
        }
        changed
    };

    if changed {
        if capability == Capability::Data && next_state == GrantState::Revoked {
            let _ = app.emit(cloud_prefs::CLOUD_PREFS_CHANGED, ());
        }
        let _ = app.emit(EPICENTER_AUTH_CHANGED, ());
    }
}

/// Fire-and-forget wrapper for synchronous callbacks (e.g. `worker.rs`).
pub fn record_grant_failure<R: Runtime>(
    app: AppHandle<R>,
    data: std::path::PathBuf,
    capability: Capability,
    failed_token: String,
    next_state: GrantState,
) {
    tauri::async_runtime::spawn(record_grant_failure_now(
        app,
        data,
        capability,
        failed_token,
        next_state,
    ));
}

fn device_label() -> String {
    #[cfg(target_os = "macos")]
    if let Ok(output) = std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
    {
        if output.status.success() {
            let name = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !name.is_empty() {
                return truncate_label(&name);
            }
        }
    }
    for var in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(val) = std::env::var(var) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return truncate_label(trimmed);
            }
        }
    }
    "Whispering".to_string()
}

fn truncate_label(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        "Whispering".to_string()
    } else {
        trimmed.to_string()
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Deserialize)]
struct DeviceStartReply {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: Option<u64>,
}

#[derive(Deserialize)]
struct ConnectionReply {
    account_id: String,
    app: String,
    label: Option<String>,
    grants: Vec<TokenReply>,
}

#[derive(Clone, Deserialize)]
struct TokenReply {
    #[serde(default)]
    token_type: String,
    #[serde(skip)]
    app: String,
    access_token: String,
    grant_id: String,
    #[serde(skip)]
    account_id: String,
    capability: String,
    #[serde(skip)]
    label: Option<String>,
    intelligence: Option<TokenIntelligence>,
}

#[derive(Debug, Clone, Deserialize)]
struct TokenIntelligence {
    provider: String,
    model: String,
    daily_limit: u32,
}

#[derive(Debug, Deserialize)]
struct OAuthErrorReply {
    error: String,
    error_description: Option<String>,
}

async fn post_json(
    endpoint: &str,
    payload: Option<&serde_json::Value>,
    bearer: Option<&str>,
    timeout: Duration,
) -> Result<(u16, Vec<u8>), String> {
    servers::send_bounded(
        reqwest::Method::POST,
        endpoint,
        bearer,
        payload,
        timeout,
        MAX_AUTH_RESPONSE,
    )
    .await
}

async fn start_device_flow(
    origin: &str,
    capability: Option<Capability>,
    label: &str,
) -> Result<DeviceStartReply, String> {
    let endpoint = format!("{origin}/oauth/device_authorization");
    let payload = serde_json::json!({
        "client_id": CLIENT_ID,
        "scope": capability.map(Capability::scope).unwrap_or("intelligence data:preferences"),
        "label": label,
    });
    let (status, body) = post_json(&endpoint, Some(&payload), None, AUTH_TIMEOUT).await?;
    if !(200..=299).contains(&status) {
        let msg = serde_json::from_slice::<OAuthErrorReply>(&body)
            .ok()
            .and_then(|e| e.error_description)
            .unwrap_or_else(|| format!("Epicenter declined authorization ({status})."));
        return Err(msg);
    }
    let reply: DeviceStartReply = serde_json::from_slice(&body)
        .map_err(|_| "Unexpected reply from Epicenter.".to_string())?;
    let expected_uri = format!("{origin}/device");
    if reply.verification_uri != expected_uri {
        return Err("Epicenter returned an unexpected verification URL.".to_string());
    }
    if reply.device_code.is_empty() || reply.user_code.is_empty() || reply.expires_in == 0 {
        return Err("Epicenter returned an incomplete device code.".to_string());
    }
    Ok(reply)
}

enum PollOutcome {
    Pending,
    SlowDown,
    Denied(String),
    Expired(String),
    Approved(Vec<TokenReply>),
}

async fn poll_device_once(origin: &str, device_code: &str) -> Result<PollOutcome, String> {
    let endpoint = format!("{origin}/oauth/token");
    let payload = serde_json::json!({
        "grant_type": DEVICE_GRANT_TYPE,
        "client_id": CLIENT_ID,
        "device_code": device_code,
    });
    let (status, body) = post_json(&endpoint, Some(&payload), None, AUTH_TIMEOUT).await?;
    if (200..=299).contains(&status) {
        let mut reply: ConnectionReply = serde_json::from_slice(&body)
            .map_err(|_| "Unexpected token reply from Epicenter.".to_string())?;
        if reply.grants.is_empty() {
            return Err("Epicenter returned an incomplete grant.".to_string());
        }
        for grant in &mut reply.grants {
            grant.account_id = reply.account_id.clone();
            grant.app = reply.app.clone();
            grant.label = reply.label.clone();
        }
        return Ok(PollOutcome::Approved(reply.grants));
    }
    let err = serde_json::from_slice::<OAuthErrorReply>(&body).ok();
    match err.as_ref().map(|e| e.error.as_str()) {
        Some("authorization_pending") => Ok(PollOutcome::Pending),
        Some("slow_down") => Ok(PollOutcome::SlowDown),
        Some("access_denied") => Ok(PollOutcome::Denied(
            err.and_then(|e| e.error_description)
                .unwrap_or_else(|| "Access was declined.".to_string()),
        )),
        Some("expired_token") => Ok(PollOutcome::Expired(
            "The sign-in code expired. Try connecting again.".to_string(),
        )),
        _ => {
            let desc = err
                .and_then(|e| e.error_description)
                .unwrap_or_else(|| format!("Epicenter returned {status}."));
            Err(desc)
        }
    }
}

async fn revoke_remote(origin: &str, token: &str) -> bool {
    let endpoint = format!("{origin}/oauth/revoke");
    matches!(
        post_json(&endpoint, None, Some(token), REVOKE_TIMEOUT).await,
        Ok((200..=299, _))
    )
}

/// Zero-network status read: loads `epicenter.json` and verifies Keychain presence locally.
#[tauri::command]
#[specta::specta]
pub async fn epicenter_status<R: Runtime>(
    app: AppHandle<R>,
    auth: State<'_, EpicenterAuth>,
) -> Result<EpicenterStatus, String> {
    let _guard = auth.io_lock().lock().await;
    let flow = auth.flow();
    let data = files::data_dir(&app)?;
    let app_clone = app.clone();
    let metadata = files::blocking(move || {
        let mut meta = load_metadata(&data)?;
        if let Some(m) = meta.as_mut() {
            data_key_locked(&app_clone, &data, m)?;
            if let Some(grant) = m.intelligence.as_mut() {
                if grant.state == GrantState::Active
                    && keys::read_named(&app_clone, Capability::Intelligence.keychain_key())?
                        .is_none()
                {
                    grant.state = GrantState::Revoked;
                }
            }

        }
        Ok(meta)
    })
    .await?;
    Ok(EpicenterStatus { metadata, flow })
}

/// Start device-code authorization for one permission, or both when connecting the account,
/// open `https://auth.epicenter.so/device` (never prefilled), and poll in the background.
#[tauri::command]
#[specta::specta]
pub async fn epicenter_connect<R: Runtime>(
    app: AppHandle<R>,
    auth: State<'_, EpicenterAuth>,
    capability: Option<Capability>,
) -> Result<AuthFlowState, String> {
    let controller = auth.inner().clone();
    // Reserve generation before the network call so a newer connect/disconnect
    // cannot be overwritten by an older slow `/oauth/device_authorization` reply.
    let generation = {
        let _guard = controller.io_lock().lock().await;
        controller.reserve()
    };
    let origin = cloud_origin();
    let label = device_label();
    let started = match start_device_flow(&origin, capability, &label).await {
        Ok(started) => started,
        Err(message) => {
            if controller.finish_if_current(
                generation,
                AuthFlowState::Failed {
                    capability,
                    message: message.clone(),
                },
            ) {
                let _ = app.emit(EPICENTER_AUTH_CHANGED, ());
            }
            return Err(message);
        }
    };
    let expires_in = started.expires_in.min(300);
    let expires_at_ms = now_ms() + (expires_in as i64) * 1000;
    let mut interval_secs = started.interval.unwrap_or(5).max(1);

    let pending = AuthFlowState::Pending {
        capability,
        user_code: started.user_code.clone(),
        verification_uri: started.verification_uri.clone(),
        expires_at_ms,
    };

    let Some(mut cancel_rx) = controller.attach_pending(generation, pending.clone()) else {
        return Ok(controller.flow());
    };
    let _ = app.emit(EPICENTER_AUTH_CHANGED, ());

    // Open https://auth.epicenter.so/device directly without prefilling user_code.
    let _ = app
        .opener()
        .open_url(&started.verification_uri, None::<&str>);

    let app_handle = app.clone();
    let device_code = started.device_code;
    tauri::async_runtime::spawn(async move {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(expires_in);
        loop {
            let wait = Duration::from_secs(interval_secs);
            if tokio::time::Instant::now() + wait >= deadline {
                if controller.finish_if_current(
                    generation,
                    AuthFlowState::Failed {
                        capability,
                        message: "The sign-in code expired. Try connecting again.".to_string(),
                    },
                ) {
                    let _ = app_handle.emit(EPICENTER_AUTH_CHANGED, ());
                }
                return;
            }
            tokio::select! {
                _ = &mut cancel_rx => return,
                _ = tokio::time::sleep(wait) => {}
            }
            if !controller.is_current(generation) {
                return;
            }
            match poll_device_once(&origin, &device_code).await {
                Ok(PollOutcome::Pending) => continue,
                Ok(PollOutcome::SlowDown) => {
                    interval_secs = (interval_secs + 5).min(30);
                    continue;
                }
                Ok(PollOutcome::Denied(message)) | Ok(PollOutcome::Expired(message)) => {
                    if controller.finish_if_current(
                        generation,
                        AuthFlowState::Failed {
                            capability,
                            message,
                        },
                    ) {
                        let _ = app_handle.emit(EPICENTER_AUTH_CHANGED, ());
                    }
                    return;
                }
                Err(message) => {
                    if controller.finish_if_current(
                        generation,
                        AuthFlowState::Failed {
                            capability,
                            message,
                        },
                    ) {
                        let _ = app_handle.emit(EPICENTER_AUTH_CHANGED, ());
                    }
                    return;
                }
                Ok(PollOutcome::Approved(replies)) => {
                    let app_io = app_handle.clone();
                    let grants = replies.clone();
                    let fallback = label.clone();
                    let result = {
                        let _guard = controller.io_lock().lock().await;
                        if !controller.is_current(generation) {
                            Err(CommitOutcome::Superseded)
                        } else {
                            let written = files::blocking(move || {
                                let data = files::data_dir(&app_io)?;
                                let (metadata, stale, permissions) = merge_connection(
                                    load_metadata(&data)?, capability, &grants, &fallback,
                                )?;
                                let previous = permissions.iter()
                                    .map(|c| keys::read_named(&app_io, c.keychain_key()))
                                    .collect::<Result<Vec<_>, _>>()?;
                                install_all(&permissions, &grants, &previous, &|key, value| match value {
                                    Some(token) => keys::write_named(&app_io, key, token),
                                    None => keys::delete_named(&app_io, key),
                                }, || save_metadata(&data, Some(&metadata)))?;
                                if stale {
                                    for other in [Capability::Intelligence, Capability::Data] {
                                        if !permissions.contains(&other) {
                                            let _ = keys::delete_named(&app_io, other.keychain_key());
                                        }
                                    }
                                    let _ = cloud_prefs::clear(&data);
                                }
                                Ok((stale, permissions, previous))
                            }).await;
                            match written {
                                Ok((stale, permissions, previous)) => {
                                    let sync = permissions.contains(&Capability::Data);
                                    if stale || sync { controller.bump_prefs_generation(); }
                                    if permissions.contains(&Capability::Intelligence) {
                                        controller.clear_intelligence_rate_limit();
                                    }
                                    Ok((stale, sync, previous))
                                }
                                Err(msg) => Err(CommitOutcome::Failed(msg)),
                            }
                        }
                    };
                    match result {
                        Ok((stale, sync, previous)) => {
                            if stale { let _ = app_handle.emit(cloud_prefs::CLOUD_PREFS_CHANGED, ()); }
                            if controller.finish_if_current(generation, AuthFlowState::Idle) {
                                let _ = app_handle.emit(EPICENTER_AUTH_CHANGED, ());
                            }
                            for old in previous.into_iter().flatten() {
                                if !replies.iter().any(|r| r.access_token == old) {
                                    let _ = revoke_remote(&origin, &old).await;
                                }
                            }
                            if sync { cloud_prefs::refresh_best_effort(app_handle.clone()); }
                        }
                        Err(outcome) => {
                            for reply in replies {
                                let _ = revoke_remote(&origin, &reply.access_token).await;
                            }
                            if let CommitOutcome::Failed(message) = outcome {
                                if controller.finish_if_current(generation, AuthFlowState::Failed { capability, message }) {
                                    let _ = app_handle.emit(EPICENTER_AUTH_CHANGED, ());
                                }
                            }
                        }
                    }
                    return;
                }
            }
        }
    });

    Ok(pending)
}

enum CommitOutcome {
    Superseded,
    Failed(String),
}

#[tauri::command]
#[specta::specta]
pub async fn epicenter_cancel<R: Runtime>(
    app: AppHandle<R>,
    auth: State<'_, EpicenterAuth>,
) -> Result<(), String> {
    let _guard = auth.io_lock().lock().await;
    auth.cancel_flow();
    let _ = app.emit(EPICENTER_AUTH_CHANGED, ());
    Ok(())
}

/// Disconnect one capability (`Some(cap)`) or the entire Epicenter connection (`None`).
/// Clears metadata & cached Cloud prefs locally right away (immediately blocking further
/// authenticated requests), removes Keychain entries, then attempts best-effort remote revocation.
#[tauri::command]
#[specta::specta]
pub async fn epicenter_disconnect<R: Runtime>(
    app: AppHandle<R>,
    auth: State<'_, EpicenterAuth>,
    capability: Option<Capability>,
) -> Result<DisconnectResult, String> {
    let guard = auth.io_lock().lock().await;
    auth.cancel_flow();
    let clears_data = matches!(capability, None | Some(Capability::Data));
    let clears_ai = matches!(capability, None | Some(Capability::Intelligence));
    if clears_data {
        auth.bump_prefs_generation();
    }
    if clears_ai {
        auth.clear_intelligence_rate_limit();
    }
    let origin = cloud_origin();
    let data = files::data_dir(&app)?;
    let app_clear = app.clone();

    let (tokens, missing_token_for_grant, keychain_delete_err): (Vec<String>, bool, Option<String>) = {
        let _guard = guard;
        files::blocking(move || -> Result<(Vec<String>, bool, Option<String>), String> {
            let existing = load_metadata(&data).ok().flatten();
            let mut revoked_tokens = Vec::new();
            let mut unreadable_expected = false;
            let mut delete_err: Option<String> = None;

            let mut take_key = |cap: Capability, expected: bool| {
                match keys::read_named(&app_clear, cap.keychain_key()) {
                    Ok(Some(t)) => revoked_tokens.push(t),
                    Ok(None) | Err(_) => {
                        if expected {
                            unreadable_expected = true;
                        }
                    }
                }
                if let Err(err) = keys::delete_named(&app_clear, cap.keychain_key()) {
                    if delete_err.is_none() {
                        delete_err = Some(err);
                    }
                }
            };

            let had_ai = existing.as_ref().and_then(|m| m.intelligence.as_ref()).is_some();
            let had_data = existing.as_ref().and_then(|m| m.data.as_ref()).is_some();
            match capability {
                None => {
                    take_key(Capability::Intelligence, had_ai);
                    take_key(Capability::Data, had_data);
                    let _ = cloud_prefs::clear(&data);
                    save_metadata(&data, None)?;
                }
                Some(cap) => {
                    take_key(
                        cap,
                        match cap {
                            Capability::Intelligence => had_ai,
                            Capability::Data => had_data,
                        },
                    );
                    if cap == Capability::Data {
                        let _ = cloud_prefs::clear(&data);
                    }
                    if let Some(mut meta) = existing {
                        match cap {
                            Capability::Intelligence => meta.intelligence = None,
                            Capability::Data => meta.data = None,
                        }
                        if meta.intelligence.is_none() && meta.data.is_none() {
                            save_metadata(&data, None)?;
                        } else {
                            save_metadata(&data, Some(&meta))?;
                        }
                    }
                }
            }
            Ok((revoked_tokens, unreadable_expected, delete_err))
        })
        .await?
    };

    if clears_data {
        let _ = app.emit(cloud_prefs::CLOUD_PREFS_CHANGED, ());
    }
    let _ = app.emit(EPICENTER_AUTH_CHANGED, ());

    let mut server_revoked = !missing_token_for_grant;
    for token in &tokens {
        if !revoke_remote(&origin, token).await {
            server_revoked = false;
        }
    }
    if let Some(err) = keychain_delete_err {
        return Err(format!(
            "Disconnected locally, but could not remove the OS Keychain entry: {err}"
        ));
    }
    Ok(DisconnectResult { server_revoked })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn reply_for(account_id: &str, capability: &str, grant_id: &str) -> TokenReply {
        TokenReply {
            token_type: "Bearer".into(),
            app: "app:whispering".into(),
            access_token: "ep_secret".into(),
            grant_id: grant_id.into(),
            account_id: account_id.into(),
            capability: capability.into(),
            label: Some("MacBook".into()),
            intelligence: capability.starts_with("intelligence").then(|| TokenIntelligence {
                provider: "Cloudflare Workers AI".into(),
                model: "llama".into(),
                daily_limit: 20,
            }),
        }
    }

    #[test]
    fn late_rate_limit_does_not_block_reconnected_account() {
        let auth = EpicenterAuth::new();
        let first = auth.reserve();
        let second = auth.reserve();
        auth.mark_intelligence_rate_limited_today(first);
        assert!(!auth.is_intelligence_rate_limited_today());
        auth.mark_intelligence_rate_limited_today(second);
        assert!(auth.is_intelligence_rate_limited_today());
    }

    // Run from the local Miniflare test only. The temporary directory stands
    // in for the OS credential store. Never touch the user's real Keychain.
    #[tokio::test]
    #[ignore = "requires the local Cloud integration fixture"]
    async fn local_worker_authorize() {
        let origin = cloud_origin();
        assert!(origin.starts_with("http://localhost:"));
        let root = std::path::PathBuf::from(std::env::var_os("WHISPERING_FIXTURE").unwrap());
        let cap = Capability::Intelligence;
        let start = start_device_flow(&origin, None, "Local test").await.unwrap();
        std::fs::write(root.join("code"), start.user_code).unwrap();
        tokio::time::sleep(Duration::from_secs(start.interval.unwrap_or(5))).await;
        let PollOutcome::Approved(reply) = poll_device_once(&origin, &start.device_code).await.unwrap()
            else { panic!("device approval failed") };
        let (meta, _, caps) = merge_connection(None, None, &reply, "Local test").unwrap();
        assert!(meta.data.is_some() && meta.intelligence.is_some());
        install_all(&caps, &reply, &[None, None], &|key, value| {
            let file = if key == cap.keychain_key() { "fake-key" } else { "fake-sync" };
            std::fs::write(root.join(file), value.unwrap()).map_err(|e| e.to_string())
        }, || save_metadata(&root, Some(&meta))).unwrap();
        for item in reply {
            assert!(!std::fs::read_to_string(root.join(METADATA_FILE)).unwrap().contains(&item.access_token));
        }
    }

    #[test]
    fn validate_the_whole_selection_before_saving_any_secret() {
        let ai = reply_for("alice", &format!("intelligence:{}", "a".repeat(64)), "ai");
        let mut sync = reply_for("alice", "records:preferences", "sync");
        sync.access_token = "different".into();
        let check = |items: &[TokenReply]| merge_connection(None, None, items, "Mac");
        assert!(check(&[]).is_err());
        assert!(check(&[sync.clone(), sync.clone()]).is_err());
        assert!(check(&[sync.clone(), ai.clone()]).is_ok());
        assert!(check(std::slice::from_ref(&sync)).is_ok());
        assert!(merge_connection(None, Some(Capability::Data), std::slice::from_ref(&ai), "Mac").is_err());
        sync.account_id = "bob".into();
        assert!(check(&[ai, sync]).is_err());
    }

    #[test]
    fn failed_second_key_or_metadata_restores_both_keys() {
        let caps = [Capability::Intelligence, Capability::Data];
        let replies = [reply_for("alice", "intelligence", "ai"), reply_for("alice", "records:preferences", "sync")];
        let before = [Some("old".to_string()), None];
        for locked in [true, false] {
            let keys = Mutex::new(before.clone());
            let result = install_all(&caps, &replies, &before, &|key, value| {
                let index = usize::from(key == Capability::Data.keychain_key());
                if locked && index == 1 { return Err("locked".into()); }
                keys.lock().unwrap()[index] = value.map(String::from);
                Ok(())
            }, || Err("disk full".into()));
            assert!(result.is_err());
            assert_eq!(*keys.lock().unwrap(), before);
        }
    }

    #[test]
    fn failed_credential_install_preserves_previous_connection() {
        let key = Mutex::new(Some("previous".to_string()));
        let failed = install_credential(Some("previous"), "new", |_| Err("locked".into()),
            || panic!("must not publish when Keychain is locked"));
        assert!(failed.is_err());
        let failed = install_credential(Some("previous"), "new", |value| {
            *key.lock().unwrap() = value.map(String::from);
            Ok(())
        }, || Err("disk full".into()));
        assert!(failed.is_err());
        assert_eq!(key.lock().unwrap().as_deref(), Some("previous"));
    }

    #[test]
    fn approval_requires_destination_offer_and_matching_account() {
        let approve = |reply: &TokenReply| merge_approved_metadata(None, Capability::Intelligence, reply, "Mac");
        let mut reply = reply_for("acct_a", "intelligence:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "gr_ai");
        let (previous, _) = approve(&reply).unwrap();
        reply.account_id = "acct_b".into();
        assert!(merge_approved_metadata(Some(previous), Capability::Intelligence, &reply, "Mac").is_err());
        reply.app = "app:other".into();
        assert!(approve(&reply).is_err());
        reply.app = "app:whispering".into();
        reply.intelligence = None;
        assert!(approve(&reply).is_err());
        assert!(!Capability::Intelligence.matches_returned_capability("intelligence:"));
        assert!(!Capability::Intelligence.matches_returned_capability("intelligence"));
        assert!(!Capability::Data.matches_returned_capability("data"));
    }

    #[test]
    fn capability_mapping_and_matching() {
        assert_eq!(Capability::Intelligence.scope(), "intelligence");
        assert_eq!(Capability::Data.scope(), "data:preferences");
        assert_eq!(
            Capability::Intelligence.keychain_key(),
            "epicenter:intelligence"
        );
        assert_eq!(Capability::Data.keychain_key(), "epicenter:data");
        assert!(Capability::Intelligence.matches_returned_capability("intelligence:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
        assert!(!Capability::Intelligence.matches_returned_capability("data:preferences"));
        assert!(Capability::Data.matches_returned_capability("data:preferences"));
        assert!(!Capability::Data.matches_returned_capability("intelligence:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
    }

    #[test]
    fn merge_enforces_same_account_in_both_orders() {
        // Order 1: Intelligence first, then Data on same account -> both present
        let (meta, replaced) = merge_approved_metadata(
            None,
            Capability::Intelligence,
            &reply_for("acct_a", "intelligence:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "gr_ai"),
            "Mac",
        )
        .unwrap();
        assert!(!replaced);
        let (both, replaced) = merge_approved_metadata(
            Some(meta.clone()),
            Capability::Data,
            &reply_for("acct_a", "data:preferences", "gr_data"),
            "Mac",
        )
        .unwrap();
        assert!(!replaced);
        assert_eq!(both.account_id, "acct_a");
        assert!(both.intelligence.is_some());
        assert!(both.data.is_some());

        // Different account while Intelligence is active -> rejected!
        assert!(merge_approved_metadata(
            Some(meta.clone()),
            Capability::Data,
            &reply_for("acct_b", "data:preferences", "gr_data_b"),
            "Mac",
        )
        .is_err());

        // Order 2: Data first, then Intelligence on different account -> rejected!
        let (data_only, _) = merge_approved_metadata(
            None,
            Capability::Data,
            &reply_for("acct_a", "data:preferences", "gr_data"),
            "Mac",
        )
        .unwrap();
        assert!(merge_approved_metadata(
            Some(data_only.clone()),
            Capability::Intelligence,
            &reply_for("acct_b", "intelligence:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "gr_ai_b"),
            "Mac",
        )
        .is_err());

        // Different account when the other slot is Revoked -> replaces stale account cleanly
        let mut revoked_ai = meta;
        revoked_ai.intelligence.as_mut().unwrap().state = GrantState::Revoked;
        let (switched, replaced) = merge_approved_metadata(
            Some(revoked_ai),
            Capability::Data,
            &reply_for("acct_b", "data:preferences", "gr_data_b"),
            "Mac",
        )
        .unwrap();
        assert!(replaced);
        assert_eq!(switched.account_id, "acct_b");
        assert!(switched.intelligence.is_none());
        assert_eq!(switched.data.unwrap().grant_id, "gr_data_b");
    }

    #[tokio::test]
    async fn device_flow_and_revoke_follow_contract_for_both_capabilities() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let expected_uri = format!("{origin}/device");
        let server = tokio::spawn(async move {
            let responses = vec![
                (
                    "200 OK",
                    serde_json::json!({
                        "device_code": "dev_secret_123",
                        "user_code": "ABCD-EFGH",
                        "verification_uri": expected_uri,
                        "expires_in": 300,
                        "interval": 5
                    })
                    .to_string(),
                ),
                (
                    "200 OK",
                    serde_json::json!({
                        "device_code": "dev_data_456",
                        "user_code": "DATA-CODE",
                        "verification_uri": expected_uri,
                        "expires_in": 300,
                        "interval": 5
                    })
                    .to_string(),
                ),
                (
                    "200 OK",
                    serde_json::json!({
                        "device_code": "dev_bad_uri",
                        "user_code": "BAD1-CODE",
                        "verification_uri": "https://evil.example/device",
                        "expires_in": 300,
                        "interval": 5
                    })
                    .to_string(),
                ),
                (
                    "400 Bad Request",
                    r#"{"error":"authorization_pending","error_description":"Waiting"}"#.to_string(),
                ),
                (
                    "400 Bad Request",
                    r#"{"error":"slow_down","error_description":"Slow down"}"#.to_string(),
                ),
                (
                    "200 OK",
                    serde_json::json!({
                        "app": "app:whispering",
                        "account_id": "0123456789abcdef0123456789abcdef",
                        "label": "Test Mac",
                        "grants": [{
                        "access_token": "ep_test_token_12345678901234567890",
                        "token_type": "Bearer",
                        "grant_id": "gr_1",
                        "capability": "records:preferences"
                        }]
                    })
                    .to_string(),
                ),
                ("200 OK", r#"{"revoked":true}"#.to_string()),
            ];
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

        let started_ai = start_device_flow(&origin, Some(Capability::Intelligence), "Test Mac")
            .await
            .unwrap();
        assert_eq!(started_ai.user_code, "ABCD-EFGH");

        let started_data = start_device_flow(&origin, Some(Capability::Data), "Test Mac")
            .await
            .unwrap();
        assert_eq!(started_data.user_code, "DATA-CODE");

        // Mismatched verification_uri MUST be rejected
        assert!(start_device_flow(&origin, Some(Capability::Data), "Test Mac")
            .await
            .is_err());

        assert!(matches!(
            poll_device_once(&origin, "dev_data_456").await.unwrap(),
            PollOutcome::Pending
        ));
        assert!(matches!(
            poll_device_once(&origin, "dev_data_456").await.unwrap(),
            PollOutcome::SlowDown
        ));
        let PollOutcome::Approved(token) =
            poll_device_once(&origin, "dev_data_456").await.unwrap()
        else {
            panic!("expected approved token");
        };
        let token = &token[0];
        assert_eq!(token.capability, "records:preferences");
        assert!(revoke_remote(&origin, &token.access_token).await);

        let requests = server.await.unwrap();
        assert_eq!(requests.len(), 7);
        for req in &requests {
            let lower = req.to_ascii_lowercase();
            assert!(!lower.contains("\r\norigin:"), "must never send Origin: {req}");
            assert!(!lower.contains("\r\ncookie:"), "must never send Cookie: {req}");
        }
        assert!(requests[0].contains("\"scope\":\"intelligence\""));
        assert!(requests[1].contains("\"scope\":\"data:preferences\""));
        assert!(requests[6].contains("authorization: Bearer ep_test_token_12345678901234567890"));
    }

    #[test]
    fn metadata_roundtrip_backward_compatible_with_phase2_files() {
        let dir = tempfile::tempdir().unwrap();
        // Phase 2 file without `data` field loads cleanly with `data: None`.
        let phase2 = serde_json::json!({
            "accountId": "0123456789abcdef0123456789abcdef",
            "label": "MacBook",
            "intelligence": {
                "grantId": "gr_1",
                "capability": "intelligence:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "provider": "Cloudflare Workers AI",
                "model": "llama",
                "dailyLimit": 20,
                "state": "active"
            }
        });
        std::fs::write(
            dir.path().join(METADATA_FILE),
            serde_json::to_vec(&phase2).unwrap(),
        )
        .unwrap();
        let loaded = load_metadata(dir.path()).unwrap().unwrap();
        assert_eq!(loaded.data, None);
        assert!(!is_data_active(dir.path()));

        let mut with_data = loaded;
        with_data.data = Some(DataGrant {
            grant_id: "gr_data".into(),
            capability: "data:preferences".into(),
            state: GrantState::Active,
        });
        save_metadata(dir.path(), Some(&with_data)).unwrap();
        assert!(is_data_active(dir.path()));

        let raw = std::fs::read_to_string(dir.path().join(METADATA_FILE)).unwrap();
        assert!(!raw.contains("ep_"));
        assert!(!raw.contains("access_token"));

        save_metadata(dir.path(), None).unwrap();
        assert_eq!(load_metadata(dir.path()).unwrap(), None);
        assert!(!is_data_active(dir.path()));
    }
}
