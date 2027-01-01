//! The person's settings, `settings.json`: one flat object, one key per
//! setting, each with a default. `Settings` is the one definition of the
//! file: its keys, their types and their defaults. The page's `Settings`
//! type and its defaults are generated from it (`bindings.gen.ts`).
//!
//! Rust alone reads and writes the file. The page reads through
//! `settings_read` and changes through `settings_update`, which merges the
//! keys it is given into the file and writes through a temporary file
//! renamed over it, so a crash mid-write leaves the old file whole. Then it
//! holds the shortcuts the file names, read again from the disk, so they
//! follow the last write to land (`shortcuts.rs`). Nothing makes updates take
//! turns: two in the same instant both read the file before either writes,
//! and the last to write wins. The setting the other changed flips back on
//! screen, and setting it again keeps it.
//!
//! No key is ever missing from what a read answers. A file that is not
//! there reads as every default, and each key is checked on its own, so a
//! missing or mistyped value costs that one setting and no other.
//!
//! A write never drops what the file holds. A key this version does not
//! know stays, and so does a known key's value this version cannot hold (a
//! provider a later version adds, say): it reads as the default and is
//! written back as it was, until an update changes that very key. A file
//! that is there and is not a JSON object is an error: acting on defaults
//! then would quietly turn off what the person turned on, and a write
//! would erase it.

use std::num::NonZeroU32;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, Runtime};

use crate::files::{in_data, replace};
use crate::shortcuts::Shortcuts;

/// The settings' file in the app's data directory.
const FILE: &str = "settings.json";
pub const MULTILINGUAL_MODEL: &str =
    "handy-computer/parakeet-tdt-0.6b-v3-gguf@main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf";

/// What `settings.json` holds, every key at its value or its default.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct Settings {
    /// Where Whispering transcribes a recording.
    #[serde(rename = "transcription.provider")]
    pub transcription_provider: Provider,
    /// The model ID from the on-device model catalog.
    #[serde(rename = "transcription.local.model")]
    pub transcription_local_model: String,
    /// Show words in the overlay while a compatible local model is recording.
    #[serde(rename = "transcription.livePreview")]
    pub live_preview: bool,
    /// A two-letter language code. Leave blank to detect the language.
    #[serde(rename = "transcription.language")]
    pub transcription_language: String,
    /// The address of the OpenAI-compatible transcription server.
    #[serde(rename = "transcription.server.baseUrl")]
    pub transcription_server_base_url: String,
    /// The transcription model name used by the server.
    #[serde(rename = "transcription.server.model")]
    pub transcription_server_model: String,
    /// The ID of the microphone to prefer. A recording uses it when it is connected and the system default when it is not. Leave it empty for the system default.
    pub microphone: Option<String>,
    /// The keys that start and stop recording from any app. Empty is off.
    #[serde(rename = "shortcut.toggle")]
    pub shortcut_toggle: String,
    /// Discard the current recording while listening. Empty disables the shortcut.
    #[serde(rename = "shortcut.cancel")]
    pub shortcut_cancel: String,
    /// Paste the finished transcript at the cursor after copying it.
    #[serde(rename = "output.paste")]
    pub output_paste: bool,
    /// Pause music and video while recording.
    #[serde(rename = "output.pauseMedia")]
    pub output_pause_media: bool,
    /// Play a sound when recording starts and stops.
    #[serde(rename = "output.sounds")]
    pub output_sounds: bool,
    /// Older recordings and transcripts are deleted when this is chosen and when the app opens. Leave it empty to keep them all.
    #[serde(rename = "recordings.keepDays")]
    pub recordings_keep_days: Option<NonZeroU32>,
    /// What cleans up each transcript: off, Epicenter Intelligence, or a custom server.
    #[serde(rename = "cleanup.provider")]
    pub cleanup_provider: CleanupProvider,
    /// The cleanup server address. Leave blank to use the transcription server.
    #[serde(rename = "cleanup.baseUrl")]
    pub cleanup_base_url: String,
    /// The chat model that cleans up transcripts.
    #[serde(rename = "cleanup.model")]
    pub cleanup_model: String,
    /// Where shared dictionary and cleanup prompt come from: None, Epicenter Cloud, or Your Epicenter.
    #[serde(rename = "preferences.source")]
    pub preferences_source: PreferencesSource,
}

/// Every setting at its default: what a fresh install reads.
impl Default for Settings {
    fn default() -> Self {
        Self {
            transcription_provider: Provider::Local,
            transcription_local_model: "parakeet-unified-en-0.6b-q8_0".into(),
            transcription_language: String::new(),
            live_preview: true,
            transcription_server_base_url: String::new(),
            transcription_server_model: String::new(),
            microphone: None,
            shortcut_toggle: "CommandOrControl+Shift+Semicolon".to_string(),
            shortcut_cancel: "Escape".to_string(),
            output_paste: false,
            output_pause_media: false,
            output_sounds: false,
            recordings_keep_days: None,
            cleanup_provider: CleanupProvider::Off,
            cleanup_base_url: String::new(),
            cleanup_model: String::new(),
            preferences_source: PreferencesSource::Off,
        }
    }
}

/// Explicit source for shared dictionary & cleanup prompt (never switches implicitly on revoke).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PreferencesSource {
    /// Local files only (`dictionary.txt`, `cleanup.md`).
    Off,
    /// Epicenter Cloud shared preferences (`cloud-prefs.json` + local overrides).
    Epicenter,
    /// Dictionary from your Epicenter (`home-dictionary.json` + local overrides).
    Home,
}

/// What cleans up a transcript. Switching keeps custom server settings intact.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CleanupProvider {
    /// Leave transcripts uncleaned.
    Off,
    /// Epicenter Intelligence (authenticated via device code).
    Epicenter,
    /// A custom OpenAI-compatible chat server.
    Server,
}

/// Which transcriber is in use. The file keeps both filled in, so a switch
/// forgets nothing.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    /// A model on this computer.
    Local,
    /// An OpenAI-compatible server.
    Server,
}

/// What transcribes a recording: a model on this computer, or a server.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Transcriber {
    Local { model: String },
    Server { base_url: String, model: String },
    Fonadalabs,
}

/// Some settings and the value each is to have, by key. It stays JSON until
/// `update` has checked each key, so a bad one is named and not just
/// refused; the page's own type says which keys and values it sends.
#[derive(Deserialize, specta::Type)]
#[serde(transparent)]
pub struct Change(
    #[specta(type = std::collections::BTreeMap<String, specta_typescript::Unknown>)]
    Map<String, Value>,
);

impl Settings {
    /// The settings in `data`, the app's data directory, or why the file
    /// there could not be read.
    pub fn read(data: &Path) -> Result<Self, String> {
        held(data).map(|held| Self::of(&held))
    }

    /// The settings the JSON `text` holds.
    #[cfg(test)]
    pub fn parse(text: &str) -> Result<Self, String> {
        parse(text).map(|held| Self::of(&held))
    }

    /// The settings `held` names. Each key is checked on its own: one this
    /// struct can hold is taken, and any other is left at its default.
    fn of(held: &Map<String, Value>) -> Self {
        let mut held = held.clone();
        migrate_fonadalabs(&mut held);
        let defaults = defaults();
        let mut read = defaults.clone();
        // A hand-written file can name a language without choosing a model.
        // An explicit model always wins, even with a saved server language.
        if let Some(language) = held.get("transcription.language").and_then(Value::as_str) {
            if !language.is_empty() && !language.eq_ignore_ascii_case("en") {
                read.insert(
                    "transcription.local.model".into(),
                    MULTILINGUAL_MODEL.into(),
                );
            }
        }
        // Legacy settings.json files had `cleanup.enabled: true` before `cleanup.provider` existed.
        if !held.contains_key("cleanup.provider")
            && held.get("cleanup.enabled").and_then(Value::as_bool) == Some(true)
        {
            read.insert("cleanup.provider".into(), "server".into());
        }
        for (key, value) in &held {
            if fits(&defaults, key, value) {
                read.insert(key.clone(), value.clone());
            }
        }
        serde_json::from_value(Value::Object(read)).unwrap_or_default()
    }

    /// Set the keys of `change` in the file in `data`, keeping the rest as
    /// the file holds them now, and answer the settings written. A key that
    /// is no setting, or a value its setting cannot hold, changes nothing.
    pub fn update(data: &Path, change: Map<String, Value>) -> Result<Self, String> {
        let mut held = held(data)?;
        migrate_fonadalabs(&mut held);
        let defaults = defaults();
        let changing_keys =
            change.contains_key("shortcut.toggle") || change.contains_key("shortcut.cancel");
        for (key, value) in change {
            if !defaults.contains_key(&key) {
                return Err(format!("\"{key}\" is not a setting"));
            }
            if !fits(&defaults, &key, &value) {
                return Err(format!("\"{key}\" cannot be {value}"));
            }
            held.insert(key, value);
        }
        // Every setting at what the file holds for it, whether or not this
        // version can read that, beside the keys that are no setting.
        let settings = Self::of(&held);
        if changing_keys
            && crate::shortcuts::same(&settings.shortcut_toggle, &settings.shortcut_cancel)
        {
            return Err("Use different shortcuts for Start and stop and Cancel recording.".into());
        }
        let mut written = settings.values();
        written.extend(held);
        write(data, &written)?;
        Ok(settings)
    }

    fn values(&self) -> Map<String, Value> {
        match serde_json::to_value(self) {
            Ok(Value::Object(values)) => values,
            _ => Map::new(),
        }
    }

    /// What transcribes a recording, or None when the provider in use is not
    /// filled in. Exactly one of the two the file keeps.
    pub fn transcriber(&self) -> Option<Transcriber> {
        let filled = |text: &String| (!text.is_empty()).then(|| text.clone());
        match self.transcription_provider {
            Provider::Local => {
                let model = filled(&self.transcription_local_model)?;
                Some(Transcriber::Local { model })
            }
            Provider::Server => {
                let base_url = filled(&self.transcription_server_base_url)?;
                if base_url.trim_end_matches('/') == crate::fonadalabs::ENDPOINT {
                    return Some(Transcriber::Fonadalabs);
                }
                Some(Transcriber::Server {
                    base_url,
                    model: filled(&self.transcription_server_model)?,
                })
            }
        }
    }
}

/// Move settings saved by the earlier development build to the server preset.
fn migrate_fonadalabs(held: &mut Map<String, Value>) {
    if held.get("transcription.provider").and_then(Value::as_str) != Some("fonadalabs") {
        return;
    }
    held.insert("transcription.provider".into(), "server".into());
    held.insert(
        "transcription.server.baseUrl".into(),
        crate::fonadalabs::ENDPOINT.into(),
    );
    held.insert("transcription.server.model".into(), "kapture_v3_1".into());
}

/// Every key at its default, as the file would hold it.
fn defaults() -> Map<String, Value> {
    Settings::default().values()
}

/// Whether `key` is a setting that can hold `value`: the defaults still
/// read as settings with it in place. This is what makes one bad value cost
/// one setting, where reading the whole file as `Settings` would cost all.
fn fits(defaults: &Map<String, Value>, key: &str, value: &Value) -> bool {
    let mut one = defaults.clone();
    one.insert(key.to_string(), value.clone()).is_some()
        && serde_json::from_value::<Settings>(Value::Object(one)).is_ok()
}

/// What the file in `data` holds, key by key; nothing when it is not there.
fn held(data: &Path) -> Result<Map<String, Value>, String> {
    let mut held = match std::fs::read(data.join(FILE)) {
        Ok(bytes) => parse(&String::from_utf8_lossy(&bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(error) => Err(format!("{FILE} could not be read: {error}")),
    }?;
    // Reads and partial updates must agree before the first explicit choice.
    if !held.contains_key("preferences.source") && data.join("home-dictionary.json").is_file() {
        held.insert("preferences.source".into(), "home".into());
    }
    Ok(held)
}

/// The keys the JSON `text` holds, or why it holds none: it is not JSON, or
/// it is JSON and no object.
fn parse(text: &str) -> Result<Map<String, Value>, String> {
    match serde_json::from_str(text) {
        Ok(Value::Object(held)) => Ok(held),
        Ok(_) => Err(format!("{FILE} could not be read: it is not a JSON object")),
        Err(error) => Err(format!("{FILE} could not be read: {error}")),
    }
}

/// Write `held` as the file in `data`, whole or not at all: one key a
/// line, in alphabetical order.
fn write(data: &Path, held: &Map<String, Value>) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("{FILE} could not be saved: {error}");
    let mut text = Vec::new();
    let mut serializer = serde_json::Serializer::with_formatter(
        &mut text,
        serde_json::ser::PrettyFormatter::with_indent(b"\t"),
    );
    held.serialize(&mut serializer)
        .map_err(|error| failed(error.into()))?;
    text.push(b'\n');
    std::fs::create_dir_all(data).map_err(failed)?;
    replace(&data.join(FILE), &text).map_err(failed)
}

/// The settings, every key at its value or its default.
#[tauri::command]
#[specta::specta]
pub async fn settings_read<R: Runtime>(app: AppHandle<R>) -> Result<Settings, String> {
    in_data(app, Settings::read).await
}

/// Set the keys of `change`, keeping every other key as the file holds it
/// now, and hold the shortcuts the file names after. Answers the settings
/// written.
#[tauri::command]
#[specta::specta]
pub async fn settings_update<R: Runtime>(
    app: AppHandle<R>,
    change: Change,
) -> Result<Settings, String> {
    let shortcuts = app.state::<Shortcuts>().inner().clone();
    in_data(app, move |data| update(data, change.0, &shortcuts)).await
}

/// One update: the file written, then the shortcuts the file names held,
/// read from the disk again rather than from the settings just written, so
/// of two updates at once the shortcuts follow the last write to land, as
/// the file does.
fn update(
    data: &Path,
    change: Map<String, Value>,
    shortcuts: &Shortcuts,
) -> Result<Settings, String> {
    let written = Settings::update(data, change)?;
    shortcuts.reread(|| Settings::read(data));
    Ok(written)
}

/// What transcribes a recording with the settings as they are, or null
/// when the provider in use is not filled in.
#[tauri::command]
#[specta::specta]
pub async fn settings_transcriber<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<Transcriber>, String> {
    settings_read(app)
        .await
        .map(|settings| settings.transcriber())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// A data directory whose settings file holds `held`.
    fn folder(held: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), held).unwrap();
        dir
    }

    fn change(change: Value) -> Map<String, Value> {
        change.as_object().unwrap().clone()
    }

    /// The file in `dir`, as JSON.
    fn file(dir: &tempfile::TempDir) -> Value {
        serde_json::from_slice(&std::fs::read(dir.path().join(FILE)).unwrap()).unwrap()
    }

    #[test]
    fn unrelated_edits_preserve_home_and_explicit_choices_across_restarts() {
        let dir = folder(r#"{"cleanup.enabled":true,"extra":42}"#);
        let data = dir.path();
        std::fs::write(
            data.join("home-dictionary.json"),
            r#"{"home":"https://home.example","revision":"1","text":"Epicenter"}"#,
        )
        .unwrap();
        let original = file(&dir);
        assert_eq!(
            Settings::read(data).unwrap().preferences_source,
            PreferencesSource::Home
        );
        assert_eq!(file(&dir), original);
        Settings::update(data, change(json!({"output.sounds":false}))).unwrap();
        let reopened = Settings::read(data).unwrap();
        assert_eq!(reopened.preferences_source, PreferencesSource::Home);
        assert_eq!(reopened.cleanup_provider, CleanupProvider::Server);
        assert_eq!(file(&dir)["extra"], 42);
        Settings::update(
            data,
            change(json!({
                "preferences.source":"off", "cleanup.provider":"off"
            })),
        )
        .unwrap();
        Settings::update(data, change(json!({"output.sounds":true}))).unwrap();
        let reopened = Settings::read(data).unwrap();
        assert_eq!(reopened.preferences_source, PreferencesSource::Off);
        assert_eq!(reopened.cleanup_provider, CleanupProvider::Off);
    }

    #[test]
    fn an_update_holds_the_shortcut_it_changed_and_a_refused_one_changes_none() {
        use crate::shortcuts::tests::Keyboard;
        let dir = tempfile::tempdir().unwrap();
        let keyboard = std::sync::Arc::new(Keyboard::default());
        let shortcuts = Shortcuts::new(keyboard.clone(), Settings::read(dir.path()));
        assert_eq!(keyboard.held(), ["CommandOrControl+Shift+Semicolon"]);

        let toggle = change(json!({ "shortcut.toggle": "Alt+KeyA", "output.sounds": true }));
        update(dir.path(), toggle, &shortcuts).unwrap();
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);

        let bad = change(json!({ "shortcut.toggle": "Alt+KeyB", "output.sound": true }));
        update(dir.path(), bad, &shortcuts).unwrap_err();
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);

        // Another update's write lands after this one's: what is held is
        // what the file says, not what this update wrote.
        let later = change(json!({ "shortcut.toggle": "Alt+KeyD" }));
        Settings::update(dir.path(), later).unwrap();
        shortcuts.reread(|| Settings::read(dir.path()));
        assert_eq!(keyboard.held(), ["Alt+KeyD"]);
        assert_eq!(file(&dir)["shortcut.toggle"], "Alt+KeyD");
    }

    #[test]
    fn a_missing_file_reads_as_the_defaults() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Settings::read(dir.path()).unwrap(), Settings::default());
    }

    #[test]
    fn a_language_only_guides_the_first_model_choice() {
        let english = Settings::parse(r#"{"transcription.language":"en"}"#).unwrap();
        assert_eq!(
            english.transcription_local_model,
            "parakeet-unified-en-0.6b-q8_0"
        );

        let dir = folder(r#"{"transcription.language":"fr"}"#);
        let first = Settings::read(dir.path()).unwrap();
        assert_eq!(first.transcription_local_model, MULTILINGUAL_MODEL);
        Settings::update(dir.path(), change(json!({"output.sounds":true}))).unwrap();
        let saved =
            Settings::update(dir.path(), change(json!({"transcription.language":"en"}))).unwrap();
        assert_eq!(saved.transcription_local_model, MULTILINGUAL_MODEL);
        assert_eq!(Settings::read(dir.path()).unwrap(), saved);
    }

    #[test]
    fn a_file_that_is_no_json_object_is_an_error_and_is_never_written_over() {
        for broken in [r#"{"cleanup.enabled": tru"#, "null", "[]", r#""x""#, ""] {
            let dir = folder(broken);
            let error = Settings::read(dir.path()).unwrap_err();
            assert!(
                error.starts_with("settings.json could not be read: "),
                "{broken}: {error}"
            );
            assert!(
                Settings::update(dir.path(), change(json!({ "output.sounds": true }))).is_err()
            );
            assert_eq!(
                std::fs::read_to_string(dir.path().join(FILE)).unwrap(),
                broken
            );
        }
    }

    #[test]
    fn one_bad_value_costs_one_setting() {
        let good = json!({
            "transcription.provider": "server",
            "output.paste": true,
            "recordings.keepDays": 30,
        });
        let all_good = Settings::parse(&good.to_string()).unwrap();
        assert_eq!(all_good.transcription_provider, Provider::Server);
        assert_eq!(all_good.recordings_keep_days, NonZeroU32::new(30));
        // Each bad value, alone in an otherwise good file, costs its own key.
        for (key, bad) in [
            ("transcription.provider", json!("cloud")),
            ("recordings.keepDays", json!(0)),
            ("recordings.keepDays", json!(1.5)),
            ("output.paste", json!("yes")),
        ] {
            let mut held = good.clone();
            held[key] = bad.clone();
            let read = Settings::parse(&held.to_string()).unwrap();
            let mut expected = serde_json::to_value(&all_good).unwrap();
            expected[key] = defaults()[key].clone();
            assert_eq!(
                serde_json::to_value(&read).unwrap(),
                expected,
                "{key}: {bad}"
            );
        }
    }

    /// A later version's value, or a hand edit, is the person's data: it
    /// reads as the default here and stays in the file as it was.
    #[test]
    fn a_value_this_version_cannot_hold_stays_in_the_file_until_its_key_is_changed() {
        let dir = folder(
            r#"{"transcription.provider": "cloud", "recordings.keepDays": "30", "output.sounds": true}"#,
        );
        let written =
            Settings::update(dir.path(), change(json!({ "output.paste": true }))).unwrap();
        assert_eq!(written.transcription_provider, Provider::Local);
        assert_eq!(written.recordings_keep_days, None);
        assert_eq!(written, Settings::read(dir.path()).unwrap());
        let held = file(&dir);
        assert_eq!(held["transcription.provider"], json!("cloud"));
        assert_eq!(held["recordings.keepDays"], json!("30"));
        assert_eq!(held["output.paste"], json!(true));

        Settings::update(dir.path(), change(json!({ "recordings.keepDays": 7 }))).unwrap();
        let held = file(&dir);
        assert_eq!(held["recordings.keepDays"], json!(7));
        assert_eq!(held["transcription.provider"], json!("cloud"));
    }

    #[test]
    fn cancel_defaults_to_escape_and_a_collision_does_not_replace_it() {
        let dir = folder(r#"{"shortcut.toggle":"Control+Shift+KeyJ"}"#);
        let duplicate = change(json!({"shortcut.cancel": "Shift+Control+KeyJ"}));
        assert!(Settings::update(dir.path(), duplicate).is_err());
        assert_eq!(
            Settings::read(dir.path()).unwrap().shortcut_cancel,
            "Escape"
        );
        Settings::update(dir.path(), change(json!({"shortcut.cancel": ""}))).unwrap();
        assert_eq!(Settings::read(dir.path()).unwrap().shortcut_cancel, "");
    }

    /// Keep unknown keys, including the former boolean Escape setting.
    #[test]
    fn an_update_merges_into_the_file_and_keeps_keys_it_does_not_know() {
        use crate::shortcuts::tests::Keyboard;
        let held = json!({
            "microphone": "usb",
            "output.sounds": true,
            "theme": "dark",
            "window": { "x": 4 },
            "shortcut.toggle": "Alt+KeyA",
            "output.pill": false,
            "shortcut.hold": "Alt+Space",
            "shortcut.escapeCancels": false,
        });
        let dir = folder(&held.to_string());
        let read = Settings::read(dir.path()).unwrap();
        assert_eq!(read.shortcut_toggle, "Alt+KeyA");
        assert_eq!(file(&dir), held, "reading writes nothing");

        let keyboard = std::sync::Arc::new(Keyboard::default());
        let shortcuts = Shortcuts::new(keyboard.clone(), Ok(read));
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        // Escape cancels whatever the old switch said.
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Escape"]);
        shortcuts.cancellable(false);
        for removed in [
            json!({ "shortcut.hold": "Alt+KeyB" }),
            json!({ "shortcut.escapeCancels": true }),
            json!({ "output.pill": true }),
        ] {
            update(dir.path(), change(removed.clone()), &shortcuts)
                .expect_err(&format!("{removed} is no setting"));
        }

        let written = update(
            dir.path(),
            change(json!({ "output.sounds": false, "recordings.keepDays": 7 })),
            &shortcuts,
        )
        .unwrap();
        assert_eq!(written, Settings::read(dir.path()).unwrap());
        assert_eq!(
            written,
            Settings {
                microphone: Some("usb".to_string()),
                recordings_keep_days: NonZeroU32::new(7),
                shortcut_toggle: "Alt+KeyA".to_string(),
                ..Settings::default()
            }
        );
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        let mut expected = defaults();
        expected.insert("microphone".to_string(), json!("usb"));
        expected.insert("recordings.keepDays".to_string(), json!(7));
        expected.insert("theme".to_string(), json!("dark"));
        expected.insert("window".to_string(), json!({ "x": 4 }));
        expected.insert("shortcut.toggle".to_string(), json!("Alt+KeyA"));
        expected.insert("output.pill".to_string(), json!(false));
        expected.insert("shortcut.hold".to_string(), json!("Alt+Space"));
        expected.insert("shortcut.escapeCancels".to_string(), json!(false));
        assert_eq!(file(&dir), Value::Object(expected));

        // A second change leaves the first, and the unknown keys, in place;
        // null is a value like any other.
        Settings::update(
            dir.path(),
            change(json!({ "output.paste": true, "microphone": null })),
        )
        .unwrap();
        let held = file(&dir);
        assert_eq!(held["recordings.keepDays"], json!(7));
        assert_eq!(held["output.paste"], json!(true));
        assert_eq!(held["microphone"], json!(null));
        assert_eq!(held["theme"], json!("dark"));
        // Nothing of the writes is left beside it.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    /// Updates do not take turns: two at once may lose one's change, which
    /// flips back on screen. Neither loses what the file held, or the file.
    #[test]
    fn updates_at_once_keep_the_file_whole_and_its_unknown_keys() {
        let dir = folder(r#"{"theme": "dark"}"#);
        let changes = [
            json!({ "output.sounds": true }),
            json!({ "output.paste": true }),
            json!({ "cleanup.provider": "epicenter" }),
            json!({ "recordings.keepDays": 7 }),
        ];
        std::thread::scope(|scope| {
            for _ in 0..10 {
                for one in &changes {
                    scope.spawn(|| Settings::update(dir.path(), change(one.clone())).unwrap());
                }
            }
        });
        let held = file(&dir);
        assert_eq!(held["theme"], json!("dark"));
        assert_eq!(held.as_object().unwrap().len(), defaults().len() + 1);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn the_file_is_written_as_a_person_would_read_it() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("made");
        Settings::update(&data, Map::new()).unwrap();
        let text = std::fs::read_to_string(data.join(FILE)).unwrap();
        assert!(
            text.starts_with("{\n\t\"cleanup.baseUrl\": \"\",\n\t"),
            "{text}"
        );
        assert!(
            text.ends_with("\"transcription.server.model\": \"\"\n}\n"),
            "{text}"
        );
    }

    #[test]
    fn an_update_that_names_no_setting_or_a_bad_value_changes_nothing() {
        let before = r#"{"output.sounds": true}"#;
        for (bad, message) in [
            (
                json!({ "output.paste": true, "output.sound": false }),
                "\"output.sound\" is not a setting",
            ),
            (
                json!({ "output.paste": true, "recordings.keepDays": 0 }),
                "\"recordings.keepDays\" cannot be 0",
            ),
            (
                json!({ "transcription.provider": "cloud" }),
                "\"transcription.provider\" cannot be \"cloud\"",
            ),
        ] {
            let dir = folder(before);
            let error = Settings::update(dir.path(), change(bad)).unwrap_err();
            assert_eq!(error, message);
            assert_eq!(
                std::fs::read_to_string(dir.path().join(FILE)).unwrap(),
                before
            );
        }
    }

    #[test]
    fn the_transcriber_is_the_provider_in_use_once_it_is_filled_in() {
        let both = Settings {
            transcription_server_base_url: "https://api.openai.com/v1".to_string(),
            transcription_server_model: "whisper-1".to_string(),
            ..Settings::default()
        };
        assert_eq!(
            both.transcriber(),
            Some(Transcriber::Local {
                model: both.transcription_local_model.clone()
            })
        );
        let server = Settings {
            transcription_provider: Provider::Server,
            ..both.clone()
        };
        assert_eq!(
            server.transcriber(),
            Some(Transcriber::Server {
                base_url: "https://api.openai.com/v1".to_string(),
                model: "whisper-1".to_string(),
            })
        );
        // The other provider being filled in never stands in for the one in use.
        for unfilled in [
            Settings {
                transcription_local_model: String::new(),
                ..both
            },
            Settings {
                transcription_server_base_url: String::new(),
                ..server.clone()
            },
            Settings {
                transcription_server_model: String::new(),
                ..server
            },
        ] {
            assert_eq!(unfilled.transcriber(), None);
        }
    }

    #[test]
    fn fonadalabs_preset_uses_native_asr_without_changing_other_servers() {
        let settings = Settings {
            transcription_provider: Provider::Server,
            transcription_server_base_url: crate::fonadalabs::ENDPOINT.into(),
            transcription_server_model: "kapture_v3_1".into(),
            ..Settings::default()
        };
        assert_eq!(settings.transcriber(), Some(Transcriber::Fonadalabs));
        assert_eq!(
            Settings {
                transcription_server_base_url: "https://api.openai.com/v1".into(),
                ..settings
            }
            .transcriber(),
            Some(Transcriber::Server {
                base_url: "https://api.openai.com/v1".into(),
                model: "kapture_v3_1".into(),
            })
        );
    }

    #[test]
    fn old_fonadalabs_choice_moves_to_the_server_preset() {
        let dir = folder(r#"{"transcription.provider":"fonadalabs"}"#);
        let loaded = Settings::read(dir.path()).unwrap();
        assert_eq!(loaded.transcription_provider, Provider::Server);
        assert_eq!(loaded.transcriber(), Some(Transcriber::Fonadalabs));

        Settings::update(dir.path(), change(json!({ "output.sounds": true }))).unwrap();
        let saved: Value =
            serde_json::from_slice(&std::fs::read(dir.path().join(FILE)).unwrap()).unwrap();
        assert_eq!(saved["transcription.provider"], "server");
        assert_eq!(saved["transcription.server.baseUrl"], crate::fonadalabs::ENDPOINT);
    }
}
