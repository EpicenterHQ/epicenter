//! The transcription server's API key, as a Keychain item (the platform's
//! credential store elsewhere) under the app's bundle identifier, one per
//! server origin: switching servers and back keeps each server's key.
//!
//! The page can set a key and ask whether one is kept; it never reads one
//! back. `servers.rs` and `cleanup.rs` read it in Rust when they send a request.

use tauri::{AppHandle, Runtime};

/// The origin of `base_url` (`https://api.openai.com`), which names its key,
/// or why `base_url` is not a trusted server address. Plaintext `http://` is
/// permitted only on loopback (`localhost`, `127.0.0.1`, `[::1]`).
pub fn origin(base_url: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(base_url)
        .map_err(|error| format!("{base_url:?} is not a server address: {error}"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http")) || url.host().is_none() {
        return Err(format!(
            "{base_url:?} must use https:// (or http:// on localhost)"
        ));
    }
    Ok(url.origin().ascii_serialization())
}

/// The key kept for `base_url`'s origin, or None when none is.
pub fn read<R: Runtime>(app: &AppHandle<R>, base_url: &str) -> Result<Option<String>, String> {
    let (origin, entry) = entry(app, base_url)?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(failed(&origin, error)),
    }
}

/// Keep `key` for `base_url`'s origin; an empty key forgets the one kept.
#[tauri::command]
#[specta::specta]
pub async fn key_set<R: Runtime>(
    app: AppHandle<R>,
    base_url: String,
    key: String,
) -> Result<(), String> {
    let (origin, entry) = entry(&app, &base_url)?;
    crate::files::blocking(move || {
        if key.is_empty() {
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(error) => Err(failed(&origin, error)),
            }
        } else {
            entry
                .set_password(&key)
                .map_err(|error| failed(&origin, error))
        }
    })
    .await
}

/// Whether a key is kept for `base_url`'s origin.
#[tauri::command]
#[specta::specta]
pub async fn key_exists<R: Runtime>(app: AppHandle<R>, base_url: String) -> Result<bool, String> {
    crate::files::blocking(move || read(&app, &base_url).map(|key| key.is_some())).await
}

/// Read a capability-scoped secret stored under a fixed internal name
/// (e.g. `"epicenter:intelligence"`). Never exposed as a Tauri command.
pub(crate) fn read_named<R: Runtime>(
    app: &AppHandle<R>,
    name: &str,
) -> Result<Option<String>, String> {
    let entry = named_entry(app, name)?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(failed(name, error)),
    }
}

/// Write a capability-scoped secret under a fixed internal name.
pub(crate) fn write_named<R: Runtime>(
    app: &AppHandle<R>,
    name: &str,
    secret: &str,
) -> Result<(), String> {
    let entry = named_entry(app, name)?;
    entry
        .set_password(secret)
        .map_err(|error| failed(name, error))
}

/// Delete a capability-scoped secret under a fixed internal name.
pub(crate) fn delete_named<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<(), String> {
    let entry = named_entry(app, name)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(failed(name, error)),
    }
}

fn named_entry<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, name).map_err(|error| failed(name, error))
}

fn entry<R: Runtime>(
    app: &AppHandle<R>,
    base_url: &str,
) -> Result<(String, keyring::Entry), String> {
    let origin = origin(base_url)?;
    let entry = keyring::Entry::new(&app.config().identifier, &origin)
        .map_err(|error| failed(&origin, error))?;
    Ok((origin, entry))
}

/// Why the key was not read or kept. It names the server, never the key.
fn failed(origin: &str, error: keyring::Error) -> String {
    format!("The API key for {origin} could not be reached in the Keychain: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_named_by_its_servers_origin() {
        assert_eq!(
            origin("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com"
        );
        assert_eq!(
            origin("https://api.openai.com:443/v1/").unwrap(),
            "https://api.openai.com"
        );
        assert_eq!(
            origin("http://localhost:8000/v1").unwrap(),
            "http://localhost:8000"
        );
        assert_eq!(
            origin("HTTPS://API.Groq.com/openai/v1").unwrap(),
            "https://api.groq.com"
        );
        for refused in [
            "",
            "api.openai.com/v1",
            "http://api.openai.com/v1",
            "ftp://example.com",
            "file:///tmp/x",
        ] {
            assert!(origin(refused).is_err(), "{refused}");
        }
    }
}
