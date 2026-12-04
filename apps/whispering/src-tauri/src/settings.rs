//! The person's settings, `settings.json`: one flat object, one key per
//! setting, each with a default. `Settings` is the one definition of the
//! file: its keys, their types and their defaults. The page's `Settings`
//! type is generated from it (`bindings.gen.ts`), and so is the input the
//! `set` action checks (`SETTINGS_SCHEMA`).
//!
//! Rust alone reads and writes the file. The page reads through
//! `settings_read` and changes through `settings_update`, which merges the
//! keys it is given into the file and writes through a temporary file
//! renamed over it, so a crash mid-write leaves the old file whole.
//!
//! No key is ever missing from what a read answers. A file that is not
//! there reads as every default, and each key is checked on its own, so a
//! missing or mistyped value costs that one setting and no other. A key
//! this version does not know stays in the file through every write. A file
//! that is there and is not JSON is an error: acting on defaults then would
//! quietly turn off what the person turned on, and a write would erase it.

use std::num::NonZeroU32;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Runtime};

use crate::files::data_dir;

/// The settings' file in the app's data directory.
const FILE: &str = "settings.json";

/// One update reads, merges and writes before the next starts.
static WRITING: Mutex<()> = Mutex::new(());

/// What `settings.json` holds, every key at its value or its default.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(default)]
pub struct Settings {
    /// Where Whispering transcribes a take.
    #[serde(rename = "transcription.provider")]
    pub transcription_provider: Provider,
    /// The model ID from the on-device model catalog.
    #[serde(rename = "transcription.local.model")]
    pub transcription_local_model: String,
    /// A two-letter language code. Leave blank to detect the language.
    #[serde(rename = "transcription.language")]
    pub transcription_language: String,
    /// The address of the OpenAI-compatible transcription server.
    #[serde(rename = "transcription.server.baseUrl")]
    pub transcription_server_base_url: String,
    /// The transcription model name used by the server.
    #[serde(rename = "transcription.server.model")]
    pub transcription_server_model: String,
    /// A microphone ID on this device. Leave it empty for the system default.
    pub microphone: Option<String>,
    /// The keys that start and stop a take from any app. Empty is off.
    #[serde(rename = "shortcut.toggle")]
    pub shortcut_toggle: String,
    /// The keys that record while they are held, from any app. Empty is off.
    #[serde(rename = "shortcut.hold")]
    pub shortcut_hold: String,
    /// Escape cancels the take under way.
    #[serde(rename = "shortcut.escapeCancels")]
    pub shortcut_escape_cancels: bool,
    /// Paste the finished transcript at the cursor after copying it.
    #[serde(rename = "output.paste")]
    pub output_paste: bool,
    /// Pause music and video while recording.
    #[serde(rename = "output.pauseMedia")]
    pub output_pause_media: bool,
    /// Play a sound when a take starts and stops.
    #[serde(rename = "output.sounds")]
    pub output_sounds: bool,
    /// Show the recording pill over other apps.
    #[serde(rename = "output.pill")]
    pub output_pill: bool,
    /// Older recordings and transcripts are deleted after the next take and when the app opens. Leave it empty to keep them all.
    #[serde(rename = "recordings.keepDays")]
    pub recordings_keep_days: Option<NonZeroU32>,
    /// Send each transcript to the cleanup model.
    #[serde(rename = "cleanup.enabled")]
    pub cleanup_enabled: bool,
    /// The cleanup server address. Leave blank to use the transcription server.
    #[serde(rename = "cleanup.baseUrl")]
    pub cleanup_base_url: String,
    /// The chat model that cleans up transcripts.
    #[serde(rename = "cleanup.model")]
    pub cleanup_model: String,
}

/// Every setting at its default: what a fresh install reads.
impl Default for Settings {
    fn default() -> Self {
        Self {
            transcription_provider: Provider::Local,
            // Parakeet, until another is chosen.
            transcription_local_model:
                "handy-computer/parakeet-tdt-0.6b-v3-gguf@main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf"
                    .to_string(),
            transcription_language: String::new(),
            transcription_server_base_url: String::new(),
            transcription_server_model: String::new(),
            microphone: None,
            shortcut_toggle: "CommandOrControl+Shift+Semicolon".to_string(),
            shortcut_hold: String::new(),
            shortcut_escape_cancels: true,
            output_paste: false,
            output_pause_media: false,
            output_sounds: false,
            output_pill: true,
            recordings_keep_days: None,
            cleanup_enabled: false,
            cleanup_base_url: String::new(),
            cleanup_model: String::new(),
        }
    }
}

/// Which transcriber is in use. The file keeps both filled in, so a switch
/// forgets nothing.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    /// A model on this computer.
    Local,
    /// An OpenAI-compatible server.
    Server,
}

/// What transcribes a take: a model on this computer, or a server.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Transcriber {
    Local { model: String },
    Server { base_url: String, model: String },
}

/// Some settings and the value each is to have, by key: any of the keys of
/// `Settings`, as the page's type says. It stays JSON until `update` has
/// checked each key, so one bad value is named and not just refused.
#[derive(Deserialize, specta::Type)]
#[serde(transparent)]
pub struct Change(#[specta(type = Settings)] Map<String, Value>);

impl Settings {
    /// The settings in `data`, the app's data directory, or why the file
    /// there could not be read.
    pub fn read(data: &Path) -> Result<Self, String> {
        held(data).map(|held| Self::of(&held))
    }

    /// The settings the JSON `text` holds. JSON that is no object holds none.
    #[cfg(test)]
    pub fn parse(text: &str) -> Result<Self, String> {
        parse(text).map(|held| Self::of(&held))
    }

    /// The settings `held` names. Each key is checked on its own: one this
    /// struct can hold is taken, and any other is left at its default.
    fn of(held: &Map<String, Value>) -> Self {
        let defaults = defaults();
        let mut read = defaults.clone();
        for (key, value) in held {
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
        let _writing = WRITING
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut held = held(data)?;
        let defaults = defaults();
        for (key, value) in change {
            if !defaults.contains_key(&key) {
                return Err(format!("\"{key}\" is not a setting"));
            }
            if !fits(&defaults, &key, &value) {
                return Err(format!("\"{key}\" cannot be {value}"));
            }
            held.insert(key, value);
        }
        let settings = Self::of(&held);
        held.retain(|key, _| !defaults.contains_key(key));
        write(data, &settings, &held)?;
        Ok(settings)
    }

    /// What transcribes a take, or None when the provider in use is not
    /// filled in. Exactly one of the two the file keeps.
    pub fn transcriber(&self) -> Option<Transcriber> {
        let filled = |text: &String| (!text.is_empty()).then(|| text.clone());
        match self.transcription_provider {
            Provider::Local => {
                let model = filled(&self.transcription_local_model)?;
                Some(Transcriber::Local { model })
            }
            Provider::Server => Some(Transcriber::Server {
                base_url: filled(&self.transcription_server_base_url)?,
                model: filled(&self.transcription_server_model)?,
            }),
        }
    }
}

/// Every key at its default, as the file would hold it.
fn defaults() -> Map<String, Value> {
    match serde_json::to_value(Settings::default()) {
        Ok(Value::Object(defaults)) => defaults,
        _ => Map::new(),
    }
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
    match std::fs::read(data.join(FILE)) {
        Ok(bytes) => parse(&String::from_utf8_lossy(&bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(error) => Err(format!("{FILE} could not be read: {error}")),
    }
}

/// The keys the JSON `text` holds. JSON that is no object holds none.
fn parse(text: &str) -> Result<Map<String, Value>, String> {
    let held: Value =
        serde_json::from_str(text).map_err(|error| format!("{FILE} could not be read: {error}"))?;
    Ok(match held {
        Value::Object(held) => held,
        _ => Map::new(),
    })
}

/// The file as written: every setting, then the keys that are none.
#[derive(Serialize)]
struct Written<'a> {
    #[serde(flatten)]
    settings: &'a Settings,
    #[serde(flatten)]
    others: &'a Map<String, Value>,
}

/// Write `settings` and the `others` to the file in `data`, through a
/// temporary file renamed over it.
fn write(data: &Path, settings: &Settings, others: &Map<String, Value>) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("{FILE} could not be saved: {error}");
    let mut text = Vec::new();
    let mut serializer = serde_json::Serializer::with_formatter(
        &mut text,
        serde_json::ser::PrettyFormatter::with_indent(b"\t"),
    );
    Written { settings, others }
        .serialize(&mut serializer)
        .map_err(|error| failed(error.into()))?;
    text.push(b'\n');
    std::fs::create_dir_all(data).map_err(failed)?;
    let temporary = data.join(format!("{FILE}.tmp"));
    std::fs::write(&temporary, text).map_err(failed)?;
    std::fs::rename(&temporary, data.join(FILE)).map_err(failed)
}

/// The settings, every key at its value or its default.
#[tauri::command]
#[specta::specta]
pub async fn settings_read<R: Runtime>(app: AppHandle<R>) -> Result<Settings, String> {
    let data = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || Settings::read(&data))
        .await
        .map_err(|error| error.to_string())?
}

/// Set the keys of `change`, keeping every other key as the file holds it
/// now. Answers the settings written.
#[tauri::command]
#[specta::specta]
pub async fn settings_update<R: Runtime>(
    app: AppHandle<R>,
    change: Change,
) -> Result<Settings, String> {
    let data = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || Settings::update(&data, change.0))
        .await
        .map_err(|error| error.to_string())?
}

/// What transcribes a take with the settings as they are, or null when the
/// provider in use is not filled in.
#[tauri::command]
#[specta::specta]
pub async fn settings_transcriber<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<Transcriber>, String> {
    settings_read(app)
        .await
        .map(|settings| settings.transcriber())
}

/// The JSON Schema of each setting, by key, for the `set` action's input.
#[cfg(test)]
pub fn schema() -> Value {
    let settings = schemars::gen::SchemaSettings::draft07().with(|settings| {
        settings.inline_subschemas = true;
    });
    let root = settings.into_generator().into_root_schema_for::<Settings>();
    serde_json::to_value(
        root.schema
            .object
            .expect("Settings is an object")
            .properties,
    )
    .expect("a schema is JSON")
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
    fn a_missing_file_reads_as_the_defaults_and_a_broken_one_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Settings::read(dir.path()).unwrap(), Settings::default());
        let broken = r#"{"cleanup.enabled": tru"#;
        std::fs::write(dir.path().join(FILE), broken).unwrap();
        let error = Settings::read(dir.path()).unwrap_err();
        assert!(
            error.starts_with("settings.json could not be read: "),
            "{error}"
        );
        // A write would erase what the person has, so it is refused too.
        assert!(Settings::update(dir.path(), change(json!({ "output.pill": false }))).is_err());
        assert_eq!(
            std::fs::read_to_string(dir.path().join(FILE)).unwrap(),
            broken
        );
    }

    /// The README shows a fresh install's `settings.json`. This is the one
    /// place a default is written twice, and the two must agree.
    #[test]
    fn the_defaults_are_the_ones_the_readme_states() {
        let readme = include_str!("../../README.md");
        let from = readme
            .find("```json\n{\n\t\"transcription.provider\"")
            .expect("the README shows the default settings.json")
            + "```json\n".len();
        let to = from + readme[from..].find("```").unwrap();
        let stated: Value = serde_json::from_str(&readme[from..to]).unwrap();
        assert_eq!(stated, Value::Object(defaults()));
    }

    #[test]
    fn one_bad_value_costs_one_setting() {
        let good = json!({
            "transcription.provider": "server",
            "transcription.server.baseUrl": "https://api.openai.com/v1",
            "microphone": "usb",
            "output.paste": true,
            "recordings.keepDays": 30,
            "cleanup.enabled": true,
        });
        let all_good = Settings::parse(&good.to_string()).unwrap();
        assert_eq!(all_good.transcription_provider, Provider::Server);
        assert_eq!(all_good.recordings_keep_days, NonZeroU32::new(30));
        // Each bad value, alone in an otherwise good file, costs its own key.
        for (key, bad) in [
            ("transcription.provider", json!("cloud")),
            ("transcription.provider", json!(null)),
            ("transcription.server.baseUrl", json!(7)),
            ("microphone", json!(false)),
            ("output.paste", json!("yes")),
            ("recordings.keepDays", json!(0)),
            ("recordings.keepDays", json!(-3)),
            ("recordings.keepDays", json!(1.5)),
            ("recordings.keepDays", json!("30")),
            ("cleanup.enabled", json!({ "on": true })),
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
        // Every value bad at once is every default, and still no error.
        let every_bad: Map<String, Value> = defaults()
            .into_iter()
            .map(|(key, _)| (key, json!([])))
            .collect();
        assert_eq!(Settings::of(&every_bad), Settings::default());
        assert_eq!(Settings::parse("[1, 2]").unwrap(), Settings::default());
    }

    #[test]
    fn an_update_merges_into_the_file_and_keeps_keys_it_does_not_know() {
        let dir = folder(
            r#"{"microphone": "usb", "output.sounds": true, "theme": "dark", "window": {"x": 4}}"#,
        );
        let written = Settings::update(
            dir.path(),
            change(json!({ "output.sounds": false, "recordings.keepDays": 7 })),
        )
        .unwrap();
        assert_eq!(written, Settings::read(dir.path()).unwrap());
        assert_eq!(
            written,
            Settings {
                microphone: Some("usb".to_string()),
                recordings_keep_days: NonZeroU32::new(7),
                ..Settings::default()
            }
        );
        let mut expected = defaults();
        expected.insert("microphone".to_string(), json!("usb"));
        expected.insert("recordings.keepDays".to_string(), json!(7));
        expected.insert("theme".to_string(), json!("dark"));
        expected.insert("window".to_string(), json!({ "x": 4 }));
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
        assert!(!dir.path().join("settings.json.tmp").exists());
    }

    #[test]
    fn the_file_is_written_as_a_person_would_read_it() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("made");
        Settings::update(&data, Map::new()).unwrap();
        let text = std::fs::read_to_string(data.join(FILE)).unwrap();
        assert!(
            text.starts_with("{\n\t\"transcription.provider\": \"local\",\n\t"),
            "{text}"
        );
        assert!(text.ends_with("\"cleanup.model\": \"\"\n}\n"), "{text}");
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
}
