//! The only home data used by the worker is the last confirmed snapshot.
//! The editor keeps unsent text separately, scoped to the trusted origin.
use crate::{cloud_prefs::PrefKey, files, servers};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};
use tauri::{AppHandle, Runtime};

const FILE: &str = "home-dictionary.json";
const LIMIT: usize = 64 * 1024;
static UPDATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct HomeSnapshot {
    pub home: String,
    #[serde(alias = "text")]
    pub dictionary: Option<String>,
    #[serde(rename = "cleanupPrompt")]
    pub cleanup_prompt: Option<String>,
}

#[derive(Debug, Deserialize, specta::Type)]
pub struct HomeEdit {
    pub key: PrefKey,
    pub base: Option<String>,
    pub next: Option<String>,
}

pub fn load(data: &Path) -> Result<Option<HomeSnapshot>, String> {
    match std::fs::read(data.join(FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| "Cannot read the saved Epicenter dictionary.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn origin(address: &str) -> Result<String, String> {
    let invalid = "Enter your trusted HTTPS Epicenter address without a path or credentials.";
    let url = reqwest::Url::parse(address.trim()).map_err(|_| invalid)?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.fragment().is_some()
        || url.query().is_some()
    {
        return Err(invalid.into());
    }
    Ok(url.origin().ascii_serialization())
}

fn markdown(body: &Option<String>) -> Value {
    match body {
        Some(text) => json!({"fields": {}, "body": text}),
        None => Value::Null,
    }
}

fn validate(key: PrefKey, text: &str) -> Result<(), String> {
    if key == PrefKey::Dictionary && text.len() > LIMIT {
        return Err("The dictionary exceeds 64 KiB.".into());
    }
    crate::cloud_prefs::validate_record_text(text)
}

async fn request(
    home: &str,
    key: PrefKey,
    save: Option<&HomeEdit>,
) -> Result<Option<String>, String> {
    let (action, input) = match save {
        Some(edit) => (
            "write",
            json!({"key":key.api_key(),"base":markdown(&edit.base),"next":markdown(&edit.next)}),
        ),
        None => ("get", json!({"key":key.api_key()})),
    };
    let offline = "Could not confirm with your Epicenter. Refresh before trying again.";
    let invalid = "Unexpected reply. Check your Epicenter address and refresh.";
    let client = servers::client_builder(home, Duration::from_secs(15))
        .map_err(|_| offline)?
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| offline)?;
    let mut response = client
        .post(format!("{home}/actions/whispering/{action}"))
        .header("Content-Type", "application/json")
        .body(input.to_string())
        .send()
        .await
        .map_err(|_| offline)?;
    if !response.status().is_success() {
        return Err(offline.into());
    }
    let mut buf = Vec::new();
    while let Some(bytes) = response.chunk().await.map_err(|_| offline)? {
        if buf.len() + bytes.len() > 256 * 1024 * 7 {
            return Err(invalid.into());
        }
        buf.extend_from_slice(&bytes);
    }
    let reply: Value = serde_json::from_slice(&buf).map_err(|_| invalid)?;
    let answer = &reply["answer"];
    if !answer["error"].is_null() {
        return Err("Epicenter declined the request. Refresh to check for changes.".into());
    }
    let data = &answer["data"];
    let record = if let Some(edit) = save {
        match data["ok"].as_bool() {
            Some(true)
                if data["current"] == markdown(&edit.next) && data.get("current").is_some() =>
            {
                ()
            }
            Some(false) => (),
            _ => return Err(invalid.into()),
        }
        data.get("current")
    } else {
        data.get("value")
    }
    .ok_or(invalid)?;
    if record.is_null() {
        return Ok(None);
    }
    if record["fields"] != json!({}) {
        return Err(invalid.into());
    }
    let text = record["body"].as_str().ok_or(invalid)?;
    validate(key, text)?;
    Ok(Some(text.to_owned()))
}

pub fn refresh_best_effort(data: std::path::PathBuf) {
    tauri::async_runtime::spawn(async move {
        let _guard = UPDATE.lock().await;
        if let Ok(Some(snapshot)) = load(&data) {
            let _ = update(&data, Some(&snapshot.home), None).await;
        }
    });
}

#[tauri::command]
#[specta::specta]
pub async fn home_snapshot<R: Runtime>(app: AppHandle<R>) -> Result<Option<HomeSnapshot>, String> {
    files::in_data(app, load).await
}

#[tauri::command]
#[specta::specta]
pub async fn home_update<R: Runtime>(
    app: AppHandle<R>,
    address: Option<String>,
    save: Option<HomeEdit>,
) -> Result<Option<HomeSnapshot>, String> {
    let _guard = UPDATE.lock().await;
    let data = files::data_dir(&app)?;
    update(&data, address.as_deref(), save.as_ref()).await
}

async fn update(
    data: &Path,
    address: Option<&str>,
    save: Option<&HomeEdit>,
) -> Result<Option<HomeSnapshot>, String> {
    let Some(address) = address else {
        if save.is_some() {
            return Err("Connect to your Epicenter first.".into());
        }
        match std::fs::remove_file(data.join(FILE)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => return Ok(None),
        }
    };
    let home = origin(address)?;
    let snapshot = if let Some(edit) = save {
        let mut snapshot = load(data)?
            .filter(|old| old.home == home)
            .ok_or("Your Epicenter changed. Refresh before saving.")?;
        let value = match edit.key {
            PrefKey::Dictionary => &mut snapshot.dictionary,
            PrefKey::CleanupPrompt => &mut snapshot.cleanup_prompt,
        };
        if *value != edit.base {
            return Err("Review the latest preference before saving.".into());
        }
        if let Some(text) = &edit.next {
            validate(edit.key, text)?;
        }
        if edit.next.is_some() || edit.base.is_some() {
            *value = request(&home, edit.key, Some(edit)).await?;
        }
        snapshot
    } else {
        let (dictionary, cleanup_prompt) = tokio::try_join!(
            request(&home, PrefKey::Dictionary, None),
            request(&home, PrefKey::CleanupPrompt, None)
        )?;
        HomeSnapshot {
            home,
            dictionary,
            cleanup_prompt,
        }
    };
    let bytes = serde_json::to_vec(&snapshot).map_err(|e| e.to_string())?;
    files::replace(&data.join(FILE), &bytes)
        .map_err(|_| "Could not store the confirmed copy. Refresh before saving again.")?;
    Ok(Some(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dictionary::Dictionary;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn original_offline_cache_is_read_without_rewriting_it() {
        let dir = tempfile::tempdir().unwrap();
        let saved = br#"{"home":"https://old.example","revision":"v1","text":"Local word"}"#;
        let path = dir.path().join(FILE);
        std::fs::write(&path, saved).unwrap();
        let result = load(dir.path()).unwrap().unwrap();
        assert_eq!(result.dictionary.as_deref(), Some("Local word"));
        assert_eq!(result.cleanup_prompt, None);
        assert_eq!(std::fs::read(path).unwrap(), saved);
    }

    #[test]
    fn trusted_origins_only() {
        assert_eq!(
            origin("https://HOME.example:4747/").unwrap(),
            "https://home.example:4747"
        );
        for addr in [
            "https://user@host",
            "http://public.example",
            "https://host/path",
            "file:///tmp",
            "https://host/?query",
        ] {
            assert!(origin(addr).is_err());
        }
    }

    #[tokio::test]
    async fn compose_refresh_and_disconnect() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let local = "Shared\ncloud CODE -> Local\num ->\n";
        std::fs::write(path.join("dictionary.txt"), local).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let home = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for _ in 0..4 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = vec![];
                let (headers, value) = loop {
                    let mut chunk = [0; 1024];
                    let n = socket.read(&mut chunk).await.unwrap();
                    assert!(n > 0);
                    request.extend_from_slice(&chunk[..n]);
                    if let Some((headers, body)) =
                        String::from_utf8_lossy(&request).split_once("\r\n\r\n")
                    {
                        if let Ok(value) = serde_json::from_str::<Value>(body) {
                            break (headers.to_owned(), value);
                        }
                    }
                };
                let shared =
                    "Shared\ncloud code -> Shadowed\ncloud code app -> Editor\num -> Noise";
                let result = if headers.starts_with("POST /actions/whispering/get ") {
                    let text = match value["key"].as_str().unwrap() {
                        "dictionary" => shared,
                        "cleanup-prompt" => "Proofread",
                        _ => panic!(),
                    };
                    json!({"value":{"fields":{},"body":text}})
                } else {
                    assert!(headers.starts_with("POST /actions/whispering/write "));
                    let base = value["base"]["body"].as_str().unwrap();
                    assert_eq!(value["key"], "dictionary");
                    assert_eq!(value["next"], json!({"fields": {}, "body":"New"}));
                    if base == shared {
                        json!({"ok":false,"current":{"fields":{},"body":"Other"}})
                    } else {
                        assert_eq!(base, "Other");
                        json!({"ok":true,"current":value["next"]})
                    }
                };
                let body = json!({"answer":{"data":result,"error":null}}).to_string();
                socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            }
        });
        let snapshot = update(path, Some(&home), None).await.unwrap().unwrap();
        assert_eq!(snapshot.cleanup_prompt.as_deref(), Some("Proofread"));
        let dict = Dictionary::read(path);
        assert_eq!(dict.terms(), ["Shared"]);
        assert_eq!(dict.replace("Cloud code app cloud code um"), "Editor Local");
        let mut edit = HomeEdit {
            key: PrefKey::Dictionary,
            base: snapshot.dictionary,
            next: Some("New".into()),
        };
        assert!(update(path, Some("https://other.example"), Some(&edit))
            .await
            .is_err());
        let conflict = update(path, Some(&home), Some(&edit))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(conflict.dictionary.as_deref(), Some("Other"));
        assert!(update(path, Some(&home), Some(&edit)).await.is_err());
        edit.base = conflict.dictionary;
        update(path, Some(&home), Some(&edit)).await.unwrap();
        server.await.unwrap();
        assert!(update(path, Some(&home), None).await.is_err());
        assert_eq!(
            load(path).unwrap().unwrap().cleanup_prompt,
            snapshot.cleanup_prompt
        );
        assert_eq!(Dictionary::read(path).terms(), ["New", "Shared"]);
        update(path, None, None).await.unwrap();
        assert_eq!(Dictionary::read(path), Dictionary::parse(local));
        assert_eq!(
            std::fs::read_to_string(path.join("dictionary.txt")).unwrap(),
            local
        );
    }
}
