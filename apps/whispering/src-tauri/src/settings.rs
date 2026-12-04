//! The person's settings, `settings.json`, as Rust reads them: one flat
//! object, one key per setting. `src/lib/data/settings.ts` defines every
//! key and writes the file; this reads the keys Rust acts on.
//!
//! A file that is not there, or is no JSON object, reads as every default,
//! and a value of the wrong kind reads as its key's default, so one bad
//! value costs one setting.

use std::path::Path;

use serde_json::{Map, Value};

/// The settings' file in the app's data directory.
const FILE: &str = "settings.json";

/// What `settings.json` holds.
#[derive(Debug, Default)]
pub struct Settings(Map<String, Value>);

impl Settings {
    /// The settings in `data`, the app's data directory.
    pub fn read(data: &Path) -> Self {
        std::fs::read(data.join(FILE))
            .map(|bytes| Self::parse(&String::from_utf8_lossy(&bytes)))
            .unwrap_or_default()
    }

    /// The settings the JSON `text` holds.
    pub fn parse(text: &str) -> Self {
        Self(serde_json::from_str(text).unwrap_or_default())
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
    fn a_missing_or_broken_file_reads_as_the_defaults() {
        let dir = tempfile::tempdir().unwrap();
        for text in [None, Some("{"), Some("[1]"), Some("")] {
            if let Some(text) = text {
                std::fs::write(dir.path().join(FILE), text).unwrap();
            }
            let settings = Settings::read(dir.path());
            assert_eq!(settings.text("cleanup.model"), "", "{text:?}");
            assert!(!settings.on("cleanup.enabled"), "{text:?}");
        }
    }

    #[test]
    fn a_value_of_the_wrong_kind_costs_only_its_own_setting() {
        let settings = Settings::parse(
            r#"{"cleanup.enabled":"yes","cleanup.model":7,"cleanup.baseUrl":"http://localhost:1/v1"}"#,
        );
        assert!(!settings.on("cleanup.enabled"));
        assert_eq!(settings.text("cleanup.model"), "");
        assert_eq!(settings.text("cleanup.baseUrl"), "http://localhost:1/v1");
    }
}
