//! The person's settings, `settings.json`, as Rust reads them: one flat
//! object, one key per setting. `src/lib/data/settings.ts` defines every
//! key and writes the file; this reads the keys Rust acts on.
//!
//! A file that is not there reads as every default, and a value of the
//! wrong kind reads as its key's default, so one bad value costs one
//! setting. A file that is there and is not JSON is an error, as it is for
//! the page: acting on defaults then would quietly turn off what the person
//! turned on.

use std::path::Path;

use serde_json::{Map, Value};

/// The settings' file in the app's data directory.
const FILE: &str = "settings.json";

/// What `settings.json` holds.
#[derive(Debug, Default)]
pub struct Settings(Map<String, Value>);

impl Settings {
    /// The settings in `data`, the app's data directory, or why the file
    /// there could not be read.
    pub fn read(data: &Path) -> Result<Self, String> {
        match std::fs::read(data.join(FILE)) {
            Ok(bytes) => Self::parse(&String::from_utf8_lossy(&bytes)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(format!("{FILE} could not be read: {error}")),
        }
    }

    /// The settings the JSON `text` holds. JSON that is no object holds none.
    pub fn parse(text: &str) -> Result<Self, String> {
        let held: Value = serde_json::from_str(text)
            .map_err(|error| format!("{FILE} could not be read: {error}"))?;
        Ok(match held {
            Value::Object(held) => Self(held),
            _ => Self::default(),
        })
    }

    /// The text setting `key`, whose default is empty.
    pub fn text(&self, key: &str) -> &str {
        self.0.get(key).and_then(Value::as_str).unwrap_or_default()
    }

    /// The switch `key`, whose default is off.
    pub fn on(&self, key: &str) -> bool {
        self.0.get(key).and_then(Value::as_bool).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_file_reads_as_the_defaults_and_a_broken_one_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::read(dir.path()).unwrap();
        assert_eq!(settings.text("cleanup.model"), "");
        assert!(!settings.on("cleanup.enabled"));
        std::fs::write(dir.path().join(FILE), r#"{"cleanup.enabled": tru"#).unwrap();
        let error = Settings::read(dir.path()).unwrap_err();
        assert!(
            error.starts_with("settings.json could not be read: "),
            "{error}"
        );
    }
}
