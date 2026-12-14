//! One explicit delivery per Saved text ID. No retry loop scans other approvals.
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
    Pending {
        version: String,
        attempted: bool,
        problem: Option<String>,
    },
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

pub fn list(db: &Connection) -> rusqlite::Result<HashMap<String, Delivery>> {
    if !db.table_exists(None, "outbox")? {
        return Ok(HashMap::new());
    }
    // Older previews did not track whether the request left the device.
    let mut query = db.prepare(if db.column_exists(None, "outbox", "attempted")? {
        "SELECT id,digest,confirmed,problem,attempted FROM outbox"
    } else {
        "SELECT id,digest,confirmed,problem,1 FROM outbox"
    })?;
    let entries = query.query_map([], |row| {
        let version = row.get(1)?;
        let problem: Option<String> = row.get(3)?;
        let state = match row.get(2)? {
            Some(confirmed) => Delivery::Sent {
                version,
                confirmed,
                deleted: problem.is_some(),
            },
            None => Delivery::Pending {
                version,
                problem,
                attempted: row.get(4)?,
            },
        };
        Ok((row.get(0)?, state))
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

pub fn cancel(db: &Connection, id: &str, version: Option<&str>) -> Result<(), String> {
    if db.table_exists(None, "outbox").map_err(|e| e.to_string())? {
        db.execute(
            "DELETE FROM outbox WHERE id=?1 AND (?2 IS NULL OR digest=?2) AND confirmed IS NULL",
            params![id, version],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn dictation_cancel<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    version: String,
) -> Result<(), String> {
    files::in_data(app, move |data| {
        let db = writer(&init(data)?)?;
        cancel(&db, &id, Some(&version))?;
        db.execute_batch("COMMIT").map_err(|e| e.to_string())
    })
    .await
}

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
const UNKNOWN: &str = "Check your connection and your home’s link, then retry.";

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
        if db.table_exists(None, "outbox").map_err(|e| e.to_string())?
            && db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM outbox WHERE homeId<>?1)",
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

    fn pending(&self, db: &Connection) -> Result<(), String> {
        db.query_row(
            "SELECT 1 FROM outbox WHERE id=? AND homeId=? AND digest=? AND confirmed IS NULL",
            params![self.id, self.home, self.version],
            |_| Ok(()),
        )
        .map_err(|_| "This delivery is no longer pending.".into())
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

    fn queue(&self, data: &Path) -> Result<(), String> {
        let home = init(data)?;
        let db = writer(&home)?;
        self.check_destination(&db)?;
        self.passage(&home, &db)?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS outbox(
            id TEXT PRIMARY KEY, homeId TEXT NOT NULL, digest TEXT NOT NULL,
            queued INTEGER NOT NULL, confirmed INTEGER, problem TEXT, attempted INTEGER NOT NULL);",
        )
        .map_err(|e| e.to_string())?;
        if !db
            .column_exists(None, "outbox", "attempted")
            .map_err(|e| e.to_string())?
        {
            db.execute_batch("ALTER TABLE outbox ADD COLUMN attempted INTEGER NOT NULL DEFAULT 1")
                .map_err(|e| e.to_string())?;
        }
        let changed = db
            .execute(
                "INSERT INTO outbox(id,homeId,digest,queued,attempted) VALUES (?1,?2,?3,?4,0)
            ON CONFLICT(id) DO UPDATE SET problem=NULL WHERE homeId=?2 AND digest=?3 AND confirmed IS NULL",
                params![self.id, self.home, self.version, worker::now_ms()],
            )
            .map_err(|e| e.to_string())?;
        if changed != 1 {
            return Err("A version of this passage was already queued. Save a new copy to send different text.".into());
        }
        db.execute_batch("COMMIT").map_err(|e| e.to_string())
    }

    fn finish(&self, data: &Path, result: Result<bool, String>) -> Result<(), String> {
        let db = writer(&init(data)?)?;
        let (confirmed, problem) = match &result {
            Ok(deleted) => (
                Some(worker::now_ms()),
                deleted.then(|| "Deleted at home".to_string()),
            ),
            Err(reason) => (None, Some(reason.clone())),
        };
        db.execute(
            "UPDATE outbox SET confirmed=?,problem=?
             WHERE id=? AND homeId=? AND digest=? AND confirmed IS NULL",
            params![confirmed, problem, self.id, self.home, self.version],
        )
        .map_err(|e| e.to_string())?;
        db.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        result.map(|_| ())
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

    async fn deliver(self: &std::sync::Arc<Self>, data: &Path) -> Result<bool, String> {
        // Verify the destination before sending even the timestamp in the ID.
        verify(&self.origin, &self.home).await?;
        let mut receipt = self
            .call("check", json!({"homeId":self.home,"id":self.id}))
            .await?;
        if receipt.get("digest") == Some(&Value::Null)
            && receipt["deleted"] == false
            && receipt["available"] == true
        {
            let data = data.to_owned();
            let request = self.clone();
            let payload = files::blocking(move || {
                let home = init(&data)?;
                let db = writer(&home)?;
                request.pending(&db)?;
                request.check_destination(&db)?;
                let payload = request.passage(&home, &db)?;
                // Commit before the POST. A crash after this point requires a receipt check.
                db.execute("UPDATE outbox SET attempted=1 WHERE id=?", [&request.id])
                    .map_err(|e| e.to_string())?;
                db.execute_batch("COMMIT").map_err(|e| e.to_string())?;
                Ok(payload)
            })
            .await?;
            receipt = self.call("receive", payload).await?;
        }
        if receipt["digest"] != self.version {
            return Err(CONFLICT.into());
        }
        receipt["deleted"].as_bool().ok_or_else(|| UNKNOWN.into())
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
    let request = std::sync::Arc::new(Request::new(id, version, &link)?);
    let approval = request.clone();
    files::in_data(app.clone(), move |data| approval.queue(data)).await?;
    let result = request.deliver(&files::data_dir(&app)?).await;
    files::in_data(app, move |data| request.finish(data, result)).await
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
    fn editing_a_pending_copy_never_substitutes_new_words_and_delete_clears_it() {
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let request = approve(data, "Public.", None, "https://studio.example.ts.net");
        request.queue(data).unwrap();
        assert!(request.finish(data, Err(UNKNOWN.into())).is_err());
        change(data, &request.id, "Public.", Some("Private.")).unwrap();
        let item = saved(data).unwrap().pop().unwrap();
        assert!(
            matches!(item.delivery,Some(Delivery::Pending {version,problem:Some(_),attempted:false}) if version!=item.version)
        );
        assert!(request.queue(data).is_err());
        let home = init(data).unwrap();
        assert!(request.passage(&home, &writer(&home).unwrap()).is_err());
        change(data, &request.id, "Private.", None).unwrap();
        assert!(list(&writer(&home).unwrap()).unwrap().is_empty());
    }

    #[test]
    fn cancelled_and_confirmed_entries_ignore_late_failures() {
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let home = init(data).unwrap();
        let request = approve(data, "Cancel", None, "https://studio.example.ts.net");
        request.queue(data).unwrap();
        {
            let db = writer(&home).unwrap();
            cancel(&db, &request.id, Some(&request.version)).unwrap();
            db.execute_batch("COMMIT").unwrap();
        }
        assert!(request.pending(&writer(&home).unwrap()).is_err());
        assert!(request.finish(data, Err(UNKNOWN.into())).is_err());
        assert!(list(&writer(&home).unwrap()).unwrap().is_empty());
        request.queue(data).unwrap();
        request.finish(data, Ok(false)).unwrap();
        assert!(request.finish(data, Err(UNKNOWN.into())).is_err());
        assert!(matches!(
            saved(data).unwrap()[0].delivery,
            Some(Delivery::Sent { .. })
        ));
        let mut other = approve(data, "Another", None, "https://other.example.ts.net");
        other.home = "a0000000-0000-0000-0000-000000000000".into();
        assert!(other.queue(data).is_err());
    }

    #[test]
    fn a_local_save_never_queues_and_disconnect_invalidates_an_open_confirmation() {
        let tmp = tempdir().unwrap();
        let data = tmp.path();
        let link = format!("https://studio.example.ts.net/#{IDENTITY}");
        configure(data, Some(parse_link(&link).unwrap())).unwrap();
        let id = keep(data, "Just local.", None).unwrap();
        let item = saved(data).unwrap().pop().unwrap();
        assert!(item.delivery.is_none());
        let request = Request::new(id, item.version, &link).unwrap();
        configure(data, None).unwrap();
        assert!(request.queue(data).is_err());
        assert!(saved(data).unwrap()[0].delivery.is_none());
        configure(data, Some(parse_link(&link).unwrap())).unwrap();
        request.queue(data).unwrap();
        configure(data, None).unwrap();
        let other = link.replace(IDENTITY, "a0000000-0000-0000-0000-000000000000");
        assert!(configure(data, Some(parse_link(&other).unwrap())).is_err());
        assert!(matches!(
            saved(data).unwrap()[0].delivery,
            Some(Delivery::Pending {
                attempted: false,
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
    fn native_outbox_and_core_agree_on_the_approved_bytes() {
        use std::{
            net::TcpListener,
            process::{Child, Command, Stdio},
            sync::Arc,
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
        let req = Arc::new(approve(
            data,
            words,
            Some("2026-12-14T09:12:00.123456+01:00"),
            &origin,
        ));
        req.queue(data).unwrap();
        assert!(tauri::async_runtime::block_on(req.deliver(data)).is_err());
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
        assert_eq!(tauri::async_runtime::block_on(req.deliver(data)), Ok(false));
        assert!(matches!(
            saved(data).unwrap()[0].delivery,
            Some(Delivery::Pending {
                attempted: true,
                ..
            })
        ));
        let file = home.join(COLLECTION).join(format!("{}.md", req.id));
        assert!(fs::read_to_string(&file).unwrap().ends_with(words));
        // The first reply never reached local storage. A retry must consult the receipt.
        fs::write(&file, "Corrected at home.").unwrap();
        let result = tauri::async_runtime::block_on(req.deliver(data));
        req.finish(data, result).unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), "Corrected at home.");
        let next = Arc::new(approve(data, words, None, &origin));
        next.queue(data).unwrap();
        assert_eq!(
            tauri::async_runtime::block_on(next.deliver(data)),
            Ok(false)
        );
    }
}
