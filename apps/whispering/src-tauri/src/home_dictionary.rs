//! The only home data used by the worker is the last confirmed snapshot.
//! The editor keeps unsent text separately, scoped to the trusted origin.
use crate::{files, servers};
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
    pub revision: String,
    pub text: String,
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

async fn request(home: &str, save: Option<&HomeSnapshot>) -> Result<HomeSnapshot, String> {
    let (action, input) = match save {
        Some(s) => ("save", json!({"text":s.text,"revision":s.revision})),
        None => ("read", json!({})),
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
        if buf.len() + bytes.len() > LIMIT * 7 {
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
    let revision = data["revision"]
        .as_str()
        .filter(|r| !r.is_empty())
        .ok_or(invalid)?;
    let text = match save {
        Some(s) => s.text.as_str(),
        None => data["text"].as_str().ok_or(invalid)?,
    };
    if text.len() > LIMIT {
        return Err("The Epicenter dictionary exceeds 64 KiB.".into());
    }
    Ok(HomeSnapshot {
        home: home.into(),
        revision: revision.into(),
        text: text.into(),
    })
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
    save: Option<HomeSnapshot>,
) -> Result<Option<HomeSnapshot>, String> {
    let _guard = UPDATE.lock().await;
    let data = files::data_dir(&app)?;
    update(&data, address.as_deref(), save.as_ref()).await
}

async fn update(
    data: &Path,
    address: Option<&str>,
    save: Option<&HomeSnapshot>,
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
    if let Some(s) = save {
        if s.text.len() > LIMIT {
            return Err("The dictionary exceeds 64 KiB.".into());
        }
        if s.home != home
            || !load(data)?.is_some_and(|old| old.home == home && old.revision == s.revision)
        {
            return Err("Your Epicenter or dictionary changed. Refresh before saving.".into());
        }
    }
    let snapshot = request(&home, save).await?;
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
            for (action, answer) in [
                (
                    "read",
                    json!({"data":{"text":"Shared\ncloud code -> Shadowed\ncloud code app -> Editor\num -> Noise","revision":"one"},"error":null}),
                ),
                ("save", json!({"error":{"message":"changed"},"data":null})),
                ("save", json!({"data":{"revision":"two"},"error":null})),
            ] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = vec![];
                loop {
                    let mut chunk = [0; 1024];
                    let n = socket.read(&mut chunk).await.unwrap();
                    assert!(n > 0);
                    request.extend_from_slice(&chunk[..n]);
                    if let Some((headers, body)) =
                        String::from_utf8_lossy(&request).split_once("\r\n\r\n")
                    {
                        if let Ok(value) = serde_json::from_str::<Value>(body) {
                            assert!(
                                headers.starts_with(&format!("POST /actions/whispering/{action} "))
                            );
                            if action == "save" {
                                assert_eq!(value, json!({"revision":"one","text":"New"}));
                            }
                            break;
                        }
                    }
                }
                let body = json!({"answer":answer}).to_string();
                socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            }
        });
        let mut draft = update(path, Some(&home), None).await.unwrap().unwrap();
        let dict = Dictionary::read(path);
        assert_eq!(dict.terms(), ["Shared", "Editor", "Local"]);
        assert_eq!(dict.replace("Cloud code app cloud code um"), "Editor Local");
        draft.text = "New".into();
        assert!(update(path, Some("https://other.example"), Some(&draft))
            .await
            .is_err());
        assert!(update(path, Some(&home), Some(&draft)).await.is_err());
        assert_eq!(Dictionary::read(path), dict);
        update(path, Some(&home), Some(&draft)).await.unwrap();
        server.await.unwrap();
        assert!(update(path, Some(&home), None).await.is_err());
        assert_eq!(load(path).unwrap().unwrap().revision, "two");
        assert_eq!(Dictionary::read(path).terms(), ["New", "Shared", "Local"]);
        update(path, None, None).await.unwrap();
        assert_eq!(Dictionary::read(path), Dictionary::parse(local));
        assert_eq!(
            std::fs::read_to_string(path.join("dictionary.txt")).unwrap(),
            local
        );
    }
}
