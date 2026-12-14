//! Send once on confirmation. Only a verified receipt is saved locally.
//! The page supplies a version, never the bytes that go on the wire.
use super::{init, parse, retired, writer, COLLECTION};
use crate::{files, recordings, servers, worker};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs, path::Path, time::Duration};
use tauri::{AppHandle, Runtime};

#[derive(Clone, Debug, serde::Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Delivery {
    Unavailable,
    Sent {
        version: String,
        confirmed: i64,
        deleted: bool,
    },
}

/// Same bytes as the receiver’s JSON.stringify([body, recordedAt ?? null]).
pub fn digest(body: &str, at: Option<&str>) -> String {
    Sha256::digest(json!([body, at]).to_string())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

// Preserve confirmed copies from the earlier preview. Never treat an old
// approval as a request to send, or let it bind this device to a home.
fn ensure_receipts(db: &Connection) -> rusqlite::Result<()> {
    if db.table_exists(None, "sent_copies")? {
        return Ok(());
    }
    db.execute_batch(
        "CREATE TABLE sent_copies(
        id TEXT PRIMARY KEY, homeId TEXT NOT NULL, digest TEXT NOT NULL,
        confirmed INTEGER NOT NULL, deleted INTEGER NOT NULL)",
    )?;
    if db.table_exists(None, "outbox")? {
        db.execute_batch(
            "INSERT INTO sent_copies
            SELECT id,homeId,digest,confirmed,problem IS NOT NULL
            FROM outbox WHERE confirmed IS NOT NULL",
        )?;
    }
    Ok(())
}

pub fn list(db: &Connection) -> rusqlite::Result<HashMap<String, Delivery>> {
    if !db.table_exists(None, "sent_copies")? && !db.table_exists(None, "outbox")? {
        return Ok(HashMap::new());
    }
    ensure_receipts(db)?;
    let mut query = db.prepare("SELECT id,digest,confirmed,deleted FROM sent_copies")?;
    let entries = query.query_map([], |row| {
        Ok((
            row.get(0)?,
            Delivery::Sent {
                version: row.get(1)?,
                confirmed: row.get(2)?,
                deleted: row.get(3)?,
            },
        ))
    })?;
    entries.collect()
}

fn destination(db: &Connection) -> Result<Option<String>, String> {
    if !db
        .table_exists(None, "destination")
        .map_err(|e| e.to_string())?
    {
        return Ok(None);
    }
    db.query_row(
        "SELECT origin || '/#' || homeId FROM destination",
        [],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn dictation_destination<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<String>, String> {
    files::in_data(app, |data| destination(&writer(&init(data)?)?)).await
}

#[derive(Clone)]
struct Request {
    id: String,
    version: String,
    origin: String,
    home: String,
}

const INVALID: &str = "Paste the complete link from your home’s Dictations action.";
const CHANGED: &str = "Saved text changed or disappeared. Reopen it to review the current copy.";
const CONFLICT: &str =
    "This ID is already in use or was deleted at home. Check Epicenter before saving a new copy.";
const UNKNOWN: &str = "Couldn’t reach Epicenter. Check your connection and your Epicenter link.";
const UNCERTAIN: &str = "Couldn’t confirm delivery. The copy may have arrived. Sending again will check for a receipt first.";

fn parse_link(link: &str) -> Result<(String, String), String> {
    let url = reqwest::Url::parse(link.trim()).map_err(|_| INVALID)?;
    let home = url.fragment().ok_or(INVALID)?;
    let origin = url.origin().ascii_serialization();
    // Trust the owner's private HTTPS endpoint. No credentials, paths,
    // redirects or implicit proxies. Plain HTTP is only for local dev.
    let trusted = (url.scheme() == "https"
        && url.host_str().is_some_and(|h| h.ends_with(".ts.net")))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port().is_some());
    if !trusted
        || link.trim() != format!("{origin}/#{home}")
        || home.len() != 36
        || !home.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
    {
        return Err(INVALID.into());
    }
    Ok((origin, home.into()))
}

async fn answer(origin: &str, action: &str, input: Value) -> Result<Value, String> {
    let endpoint = format!("{}/actions/dictations/{action}", origin);
    let client = servers::client_builder(&endpoint, Duration::from_secs(8))
        .map_err(|_| UNKNOWN)?
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| UNKNOWN)?;
    let mut response = client
        .post(endpoint)
        .header("content-type", "application/json")
        .body(input.to_string())
        .send()
        .await
        .map_err(|_| UNKNOWN)?;
    if response.status() != 200 {
        return Err(UNKNOWN.into());
    }
    // Each delivery action produces one answer and no streaming updates.
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNKNOWN)? {
        if bytes.len() + chunk.len() > 16384 {
            return Err(UNKNOWN.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let mut envelope: Value = serde_json::from_slice(&bytes).map_err(|_| UNKNOWN)?;
    if envelope["answer"].get("error") != Some(&Value::Null) {
        return Err(UNKNOWN.into());
    }
    Ok(envelope["answer"]["data"].take())
}

async fn verify(origin: &str, home: &str) -> Result<(), String> {
    if answer(origin, "link", json!({"origin":origin})).await? != format!("{origin}/#{home}") {
        return Err("The address points to another home. Check your link.".into());
    }
    Ok(())
}

fn configure(data: &Path, link: Option<(String, String)>) -> Result<(), String> {
    let db = writer(&init(data)?)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS destination(
        singleton INTEGER PRIMARY KEY CHECK(singleton=1),
        homeId TEXT NOT NULL, origin TEXT NOT NULL);",
    )
    .map_err(|e| e.to_string())?;
    if let Some((origin, home)) = link {
        ensure_receipts(&db).map_err(|e| e.to_string())?;
        if db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sent_copies WHERE homeId<>?1)",
                [&home],
                |r| r.get::<_, bool>(0),
            )
            .map_err(|e| e.to_string())?
        {
            return Err(
                "Your deliveries belong to another Epicenter. Reconnect the same home.".into(),
            );
        }
        if db
            .table_exists(None, "archive")
            .map_err(|e| e.to_string())?
            && db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM archive WHERE identity=?)",
                    [&home],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(|e| e.to_string())?
        {
            return Err(
                "Choose a separate home. This folder already holds your local text.".into(),
            );
        }

        db.execute(
            "INSERT OR REPLACE INTO destination VALUES(1,?,?)",
            params![home, origin],
        )
        .map_err(|e| e.to_string())?;
    } else {
        db.execute("DELETE FROM destination", [])
            .map_err(|e| e.to_string())?;
    }
    db.execute_batch("COMMIT").map_err(|e| e.to_string())
}

/// Settings verifies a home without disclosing anything about the local collection.
#[tauri::command]
#[specta::specta]
pub async fn dictation_connect<R: Runtime>(
    app: AppHandle<R>,
    link: Option<String>,
) -> Result<(), String> {
    let parsed = link.as_deref().map(parse_link).transpose()?;
    if let Some((origin, home)) = &parsed {
        verify(origin, home).await?;
    }
    files::in_data(app, move |data| configure(data, parsed)).await
}

impl Request {
    fn new(id: String, version: String, link: &str) -> Result<Self, String> {
        if recordings::recorded_at(&id).is_none()
            || id.len() != 33
            || !id.as_bytes()[25..]
                .iter()
                .all(|c| c.is_ascii_digit() || c.is_ascii_lowercase())
        {
            return Err("Save this passage as a new copy in Whispering first.".into());
        }
        let (origin, home) = parse_link(link)?;
        Ok(Self {
            id,
            version,
            origin,
            home,
        })
    }

    fn passage(&self, home: &Path, db: &Connection) -> Result<Value, String> {
        let path = home.join(COLLECTION).join(format!("{}.md", self.id));
        if retired(db, &self.id)? || !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
            return Err(CHANGED.into());
        }
        let note = fs::read_to_string(path).map_err(|_| CHANGED)?;
        let (body, at) = parse(&note)?;
        let at = at.map(|(s, _)| s);
        if body.trim().is_empty() || digest(body, at.as_deref()) != self.version {
            return Err(CHANGED.into());
        }
        let mut payload = json!({"homeId":self.home,"id":self.id,"body":body});
        if let Some(time) = at {
            payload["recordedAt"] = Value::String(time);
        }
        Ok(payload)
    }

    fn check_destination(&self, db: &Connection) -> Result<(), String> {
        if destination(db)? != Some(format!("{}/#{}", self.origin, self.home)) {
            return Err("The connection changed. Review the destination again.".into());
        }
        Ok(())
    }

    fn remember(&self, data: &Path, deleted: bool) -> Result<(), String> {
        let db = writer(&init(data)?)?;
        self.check_destination(&db)?;
        ensure_receipts(&db).map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO sent_copies(id,homeId,digest,confirmed,deleted) VALUES (?,?,?,?,?)
             ON CONFLICT(id) DO NOTHING",
            params![self.id, self.home, self.version, worker::now_ms(), deleted],
        )
        .map_err(|e| e.to_string())?;
        db.execute_batch("COMMIT").map_err(|e| e.to_string())
    }

    async fn call(&self, action: &str, input: Value) -> Result<Value, String> {
        let answer = answer(&self.origin, action, input).await?;
        if answer["homeId"] != self.home || answer["id"] != self.id {
            return Err(
                "This home or receipt doesn’t match. Check the link before retrying.".into(),
            );
        }
        Ok(answer)
    }

    async fn send(&self, data: &Path) -> Result<bool, String> {
        let root = data.to_owned();
        let request = self.clone();
        files::blocking(move || request.check_destination(&writer(&init(&root)?)?)).await?;
        // Verify the home before revealing even the timestamp in the saved ID.
        verify(&self.origin, &self.home).await?;
        let mut receipt = self
            .call("check", json!({"homeId":self.home,"id":self.id}))
            .await?;
        if receipt.get("digest") == Some(&Value::Null)
            && receipt["deleted"] == false
            && receipt["available"] == true
        {
            let root = data.to_owned();
            let request = self.clone();
            let payload = files::blocking(move || {
                let home = init(&root)?;
                let db = writer(&home)?;
                request.check_destination(&db)?;
                request.passage(&home, &db)
            })
            .await?;
            receipt = self.call("receive", payload).await.map_err(|_| UNCERTAIN)?;
        }
        if receipt["digest"] != self.version {
            return Err(CONFLICT.into());
        }
        receipt["deleted"].as_bool().ok_or_else(|| UNCERTAIN.into())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn dictation_send<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    version: String,
    link: String,
) -> Result<(), String> {
    let request = Request::new(id, version, &link)?;
    let deleted = request.send(&files::data_dir(&app)?).await?;
    files::in_data(app, move |data| request.remember(data, deleted))
        .await
        .map_err(|_| {
            "Epicenter received the copy, but Whispering couldn’t save the receipt on this device."
                .into()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kept::{change, keep, list as saved};
    use tempfile::tempdir;

    const IDENTITY: &str = "e22d015a-cf87-49a3-ae38-76012e0fd750";

    fn approve(data: &Path, body: &str, at: Option<&str>, origin: &str) -> Request {
        let id = keep(data, body, at).unwrap();
        let item = saved(data)
            .unwrap()
            .into_iter()
            .find(|v| v.id == id)
            .unwrap();
        let link = format!("{origin}/#{IDENTITY}");
        configure(data, Some(parse_link(&link).unwrap())).unwrap();
        Request::new(id, item.version, &link).unwrap()
    }

    #[test]
    fn editing_or_deleting_a_passage_invalidates_an_open_preview() {
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let request = approve(data, "Public.", None, "https://studio.example.ts.net");
        let home = init(data).unwrap();
        change(data, &request.id, "Public.", Some("Private.")).unwrap();
        assert!(request.passage(&home, &writer(&home).unwrap()).is_err());
        change(data, &request.id, "Private.", None).unwrap();
        assert!(request.passage(&home, &writer(&home).unwrap()).is_err());
    }

    #[test]
    fn disconnect_invalidates_the_preview_and_confirmed_copies_remember_their_home() {
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let origin = "https://studio.example.ts.net";
        let request = approve(data, "Just local.", None, origin);
        assert!(saved(data).unwrap()[0].delivery.is_none());
        configure(data, None).unwrap();
        assert!(tauri::async_runtime::block_on(request.send(data))
            .unwrap_err()
            .contains("connection changed"));
        configure(data, Some((origin.into(), IDENTITY.into()))).unwrap();
        request.remember(data, false).unwrap();
        change(data, &request.id, "Just local.", Some("Edited.")).unwrap();
        let item = saved(data).unwrap().pop().unwrap();
        assert!(
            matches!(item.delivery, Some(Delivery::Sent {version,..}) if version!=item.version)
        );
        assert!(configure(data, Some((origin.into(), "another".into()))).is_err());
    }

    #[test]
    fn previous_preview_only_imports_confirmed_copies() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE outbox(id,homeId,digest,confirmed,problem);
            INSERT INTO outbox VALUES ('a','old','a',NULL,'Offline'),('b','home','b',123,NULL)",
        )
        .unwrap();
        let copies = list(&db).unwrap();
        assert_eq!(copies.len(), 1);
        assert!(matches!(
            copies.get("b"),
            Some(Delivery::Sent {
                confirmed: 123,
                deleted: false,
                ..
            })
        ));
    }

    #[test]
    fn only_a_canonical_private_link_can_be_used() {
        let id = recordings::time_id(worker::now_ms());
        for origin in [
            "https://wrong.ts.net.example",
            "http://public.ts.net",
            "https://user@right.ts.net",
            "https://right.ts.net/redirect",
            "https://right.ts.net?query",
            "http://127.0.0.2:8080",
        ] {
            assert!(
                Request::new(id.clone(), String::new(), &format!("{origin}/#{IDENTITY}")).is_err()
            );
        }
    }

    #[cfg(all(unix, debug_assertions))]
    #[test]
    #[ignore = "requires Bun and a built @epicenter/core"]
    fn offline_send_leaves_no_work_and_an_explicit_send_checks_the_receipt() {
        use std::{
            net::TcpListener,
            process::{Child, Command, Stdio},
        };
        struct Server(Child);
        impl Drop for Server {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let home = data.join("separate");
        fs::create_dir(&home).unwrap();
        let app = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let module = app.join("scripts/dictations-outbox.ts");
        let entry = format!(
            "import {{archiveTrial}} from {module:?};export default archiveTrial(import.meta.dir);"
        );
        fs::write(home.join("epicenter.ts"), entry).unwrap();
        fs::create_dir(home.join(".epicenter")).unwrap();
        let db = writer(&home).unwrap();
        db.execute_batch("CREATE TABLE archive(identity TEXT NOT NULL)")
            .unwrap();
        db.execute("INSERT INTO archive VALUES (?)", [IDENTITY])
            .unwrap();
        db.execute_batch("COMMIT").unwrap();
        drop(db);
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let origin = format!("http://127.0.0.1:{port}");
        let words = "---\r\n姓名 👋\t\u{1}\n\n";
        let req = approve(
            data,
            words,
            Some("2026-12-14T09:12:00.123456+01:00"),
            &origin,
        );
        assert!(tauri::async_runtime::block_on(req.send(data)).is_err());
        let item = saved(data).unwrap().pop().unwrap();
        assert_eq!(item.body, words);
        assert!(item.delivery.is_none());
        assert!(!writer(&init(data).unwrap())
            .unwrap()
            .table_exists(None, "outbox")
            .unwrap());
        let mut server = Server(
            Command::new("bun")
                .current_dir(&home)
                .args(["--no-env-file", "--no-install"])
                .arg(app.join("node_modules/@epicenter/core/dist/command/bin.js"))
                .args(["--port", &port.to_string(), "serve"])
                .stdout(Stdio::null())
                .spawn()
                .unwrap(),
        );
        for _ in 0..120 {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
                break;
            }
            assert!(server.0.try_wait().unwrap().is_none());
            std::thread::sleep(Duration::from_millis(30));
        }
        assert_eq!(tauri::async_runtime::block_on(req.send(data)), Ok(false));
        let file = home.join(COLLECTION).join(format!("{}.md", req.id));
        assert!(fs::read_to_string(&file).unwrap().ends_with(words));
        // The first reply never reached local storage. A retry must consult the receipt.
        fs::write(&file, "Corrected at home.").unwrap();
        let deleted = tauri::async_runtime::block_on(req.send(data)).unwrap();
        req.remember(data, deleted).unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), "Corrected at home.");
        assert!(matches!(
            saved(data).unwrap()[0].delivery,
            Some(Delivery::Sent { .. })
        ));
    }
}
