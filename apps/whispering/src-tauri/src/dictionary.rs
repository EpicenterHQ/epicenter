//! The dictionary, `dictionary.txt`: words to spell as written, and
//! `heard -> written` replacements. The worker reads one dictionary per recording.
//! Its words guide recognition only. Its rules run once before delivery.
//!
//! ```txt
//! Epicenter
//! whisper ring -> Whispering
//! um ->
//! ```
//!
//! A bare line is a word to spell as written. `heard -> written` replaces
//! `heard` wherever it stands as whole words, in any case; an empty
//! `written` deletes it, which covers filler words. Blank lines are skipped.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;

use crate::files::TextFile;
use crate::settings::{PreferencesSource, Settings};

/// A dictionary line `heard -> written`: what the model wrote, and what to
/// write instead.
#[derive(Debug, PartialEq)]
struct Replacement {
    heard: String,
    written: String,
}

/// What `dictionary.txt` says.
#[derive(Debug, Default, PartialEq)]
pub struct Dictionary {
    /// Words to spell as written: bare lines, once each in file order.
    hints: Vec<String>,
    replacements: Vec<Replacement>,
}

/// White space as a line of the dictionary is trimmed of it: Unicode's, and
/// the byte order mark some editors put first in a file.
pub fn is_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// A letter or digit next to a match means it is part of a longer word.
fn is_word(c: char) -> bool {
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]").unwrap());
    WORD.is_match(c.encode_utf8(&mut [0; 4]))
}

impl Dictionary {
    /// Append local entries so they win ties without editing either file.
    /// Reads at most ONE shared source matching the user's explicit `preferences.source`
    /// setting (`Off`, `Epicenter`, or `Home`) — connection status never switches sources.
    pub fn read(data: &Path) -> Self {
        let source = Settings::read(data)
            .map(|s| s.preferences_source)
            .unwrap_or(PreferencesSource::Off);
        Self::read_for(data, source)
    }

    pub fn read_for(data: &Path, source: PreferencesSource) -> Self {
        let local = TextFile::Dictionary
            .read(data)
            .ok()
            .flatten()
            .unwrap_or_default();
        let shared = match source {
            PreferencesSource::Off => None,
            PreferencesSource::Epicenter => crate::cloud_prefs::load_active_dictionary(data),
            PreferencesSource::Home => crate::home_dictionary::load(data)
                .ok()
                .flatten()
                .and_then(|shared| shared.dictionary),
        };
        match shared {
            Some(text) => Self::parse(&format!("{text}\n{local}")),
            None => Self::parse(&local),
        }
    }

    /// > Read left to right. At each position, use the longest matching
    /// > phrase. If the same phrase is defined twice, the last line wins.
    ///
    /// Only bare lines go to the recognition model. A replacement is
    /// local, even when its output happens to be a useful spelling.
    pub fn parse(text: &str) -> Self {
        let mut seen = HashSet::new();
        let mut hints = Vec::new();
        let mut rules = BTreeMap::new();
        for line in text.lines() {
            let line = line.trim_matches(is_space);
            if let Some((heard, written)) = line.split_once("->") {
                let heard = heard.trim_matches(is_space).to_lowercase();
                if !heard.is_empty() {
                    rules.insert(heard, written.trim_matches(is_space).to_owned());
                }
            } else if !line.is_empty() && seen.insert(line) {
                hints.push(line.to_owned());
            }
        }
        let mut replacements: Vec<_> = rules
            .into_iter()
            .map(|(heard, written)| Replacement { heard, written })
            .collect();
        replacements.sort_by_key(|rule| std::cmp::Reverse(rule.heard.encode_utf16().count()));
        Self {
            hints,
            replacements,
        }
    }

    /// What goes to a transcription model as its prompt, or None when the
    /// dictionary has no words for it.
    pub fn hint_prompt(&self) -> Option<String> {
        (!self.hints.is_empty()).then(|| format!("{}.", self.hints.join(", ")))
    }

    pub fn terms(&self) -> &[String] {
        &self.hints
    }

    /// `text` with every replacement applied in one pass, so a written word
    /// is never replaced again. Only compare phrases at the current position.
    /// A deletion takes an immediate comma and at most one separator.
    pub fn replace(&self, text: &str) -> String {
        if self.replacements.is_empty() {
            return text.to_string();
        }
        let heard_at_start: Vec<(Regex, &str, &str)> = self
            .replacements
            .iter()
            .filter_map(|Replacement { heard, written }| {
                let pattern = Regex::new(&format!(r"\A(?i:{})", regex::escape(heard))).ok()?;
                Some((pattern, heard.as_str(), written.as_str()))
            })
            .collect();

        let mut replaced = String::with_capacity(text.len());
        let mut at = 0;
        while let Some(next) = text[at..].chars().next() {
            let rest = &text[at..];
            let inside_a_word = text[..at].chars().next_back().is_some_and(is_word);
            let found = (!inside_a_word)
                .then(|| {
                    heard_at_start.iter().find_map(|(pattern, heard, written)| {
                        let said = pattern.find(rest)?.as_str();
                        let goes_on = rest[said.len()..].chars().next().is_some_and(is_word);
                        (!goes_on).then_some((said, *heard, *written))
                    })
                })
                .flatten();
            let Some((said, heard, written)) = found else {
                replaced.push(next);
                at += next.len_utf8();
                continue;
            };
            let comma = rest[said.len()..].starts_with(',');
            // Two letters can match in any case and still differ in lower
            // case (`ſ` and `s`); such a match is left as it was said.
            let written = if said.to_lowercase() == heard {
                written
            } else {
                said
            };
            at += said.len() + usize::from(comma);
            if !written.is_empty() {
                replaced.push_str(written);
                if comma {
                    replaced.push(',');
                }
            } else {
                // A deletion owns one separator. Leave all other formatting alone.
                let rest = &text[at..];
                if rest.starts_with([' ', '\t']) {
                    at += 1;
                } else if (rest.is_empty()
                    || rest.starts_with(['\r', '\n', ',', '.', '!', '?', ';', ':']))
                    && replaced.ends_with([' ', '\t'])
                {
                    replaced.pop();
                }
            }
        }
        replaced
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn replacement(heard: &str, written: &str) -> Replacement {
        Replacement {
            heard: heard.to_string(),
            written: written.to_string(),
        }
    }

    #[test]
    fn reads_hints_replacements_and_deletions() {
        for (row, text, expected) in [
            (
                "skipping blank lines",
                "Epicenter\n\nwhisper ring -> Whispering\num ->\n  Tauri  \nepic center -> Epicenter\n",
                Dictionary {
                    hints: ["Epicenter", "Tauri"].map(String::from).to_vec(),
                    replacements: vec![
                        replacement("whisper ring", "Whispering"),
                        replacement("epic center", "Epicenter"),
                        replacement("um", ""),
                    ],
                },
            ),
            (
                "ignoring a replacement with nothing heard",
                " -> Whispering",
                Dictionary::default(),
            ),
            (
                "from a file saved with a byte order mark and Windows line ends",
                "\u{feff}Epicenter\r\num ->\r\n",
                Dictionary {
                    hints: vec!["Epicenter".to_string()],
                    replacements: vec![replacement("um", "")],
                },
            ),
        ] {
            assert_eq!(Dictionary::parse(text), expected, "{row}");
        }
    }

    #[test]
    fn only_bare_entries_reach_recognition() {
        let dictionary = Dictionary::parse(
            "First\nTory -> Tauri\num -> Noise\nSecond\ntory -> Torii\nUM ->\nFirst",
        );
        assert_eq!(dictionary.terms(), ["First", "Second"]);
        assert_eq!(dictionary.replace("Um, Tory"), "Torii");
        assert_eq!(
            Dictionary::parse("Tauri\ntory -> Tauri\ntory ->").terms(),
            ["Tauri"]
        );
    }

    #[test]
    fn a_spelling_and_a_correction_can_be_requested_independently() {
        let spelling = Dictionary::parse("Claude Code");
        assert_eq!(spelling.replace("cloud code"), "cloud code");
        let rule = Dictionary::parse("cloud code -> Claude Code");
        assert!(rule.terms().is_empty());
        assert_eq!(rule.replace("cloud code"), "Claude Code");
        let both = Dictionary::parse("cloud code -> Claude Code\nClaude Code");
        assert_eq!(both.terms(), spelling.terms());
        assert_eq!(both.replace("cloud code"), "Claude Code");
    }

    #[test]
    fn longest_at_the_first_position_beats_a_later_start() {
        for rules in [
            "new -> Old\nnew york -> NY\nyork city hall -> YCH",
            "york city hall -> YCH\nnew york -> NY\nnew -> Old",
        ] {
            assert_eq!(
                Dictionary::parse(rules).replace("New York City Hall"),
                "NY City Hall"
            );
        }
    }

    #[test]
    fn the_hints_go_as_one_sentence_or_not_at_all() {
        assert_eq!(
            Dictionary::parse("Epicenter\nwhisper ring -> Whispering").hint_prompt(),
            Some("Epicenter.".to_string())
        );
        assert_eq!(
            Dictionary::parse("um ->\nmy shortcut -> private expansion").hint_prompt(),
            None
        );
    }

    #[test]
    fn replaces_whole_words_from_the_dictionary() {
        const WORDS: &str =
            "whisper ring -> Whispering\nwhisper -> Whisper\num ->\nlike ->\nmy address -> 1 Main St";
        for (row, words, text, expected) in [
            (
                "in any case, the longest first",
                WORDS,
                "I use Whisper Ring daily",
                "I use Whispering daily",
            ),
            ("a shorter match alone", WORDS, "a whisper", "a Whisper"),
            (
                "leaving a match inside a longer word alone",
                WORDS,
                "whispered and drumming",
                "whispered and drumming",
            ),
            (
                "a digit is part of a word on either side",
                "b -> be",
                "b4 4b b",
                "b4 4b be",
            ),
            (
                "a longer match that runs into a word gives way to a shorter one",
                WORDS,
                "whisper ringing",
                "Whisper ringing",
            ),
            (
                "deleting with the comma after it and tidying the spacing",
                WORDS,
                "Um, so I, um, think so um.",
                "so I, think so.",
            ),
            (
                "a replacement keeps the comma after it",
                WORDS,
                "whisper ring, my address, done",
                "Whispering, 1 Main St, done",
            ),
            (
                "a deletion at the start of a later line leaves no gap",
                WORDS,
                "one\num, two",
                "one\ntwo",
            ),
            (
                "an unmatched rule leaves formatting alone",
                WORDS,
                "  a  b  \n\t,c ! ",
                "  a  b  \n\t,c ! ",
            ),
            (
                "only the deleted word loses a separator",
                "um ->\nx -> a  b",
                "\tum, x  world um.\r\n  keep  this",
                "\ta  b  world.\r\n  keep  this",
            ),
            (
                "never replacing what it wrote",
                "a -> b\nb -> c",
                "a b",
                "b c",
            ),
            (
                "a later line for the same words wins",
                "Tory -> Tauri\ntory -> Torii",
                "use tory",
                "use Torii",
            ),
            (
                "words outside ASCII in any case",
                "écoute -> Écoute!\n東京 -> Tokyo",
                "ÉCOUTE moi",
                "Écoute! moi",
            ),
            (
                "words outside ASCII only as whole words",
                "écoute -> Écoute!\n東京 -> Tokyo",
                "réécoute",
                "réécoute",
            ),
            (
                "words outside ASCII with no spaces between them stay whole",
                "écoute -> Écoute!\n東京 -> Tokyo",
                "東京都",
                "東京都",
            ),
            (
                "words outside ASCII before a full stop",
                "écoute -> Écoute!\n東京 -> Tokyo",
                "to 東京.",
                "to Tokyo.",
            ),
            (
                "marks in what is heard are plain text",
                "c++ -> C++\n(sic) ->",
                "I write c++ (sic) daily",
                "I write C++ daily",
            ),
            (
                "an empty dictionary changes nothing, not even the spacing",
                "",
                " a  b ",
                " a  b ",
            ),
        ] {
            assert_eq!(Dictionary::parse(words).replace(text), expected, "{row}");
        }
    }

    #[test]
    fn explicit_preferences_source_never_silently_switches_between_cloud_and_home() {
        use crate::cloud_prefs::{self, CloudPrefs};
        use crate::epicenter::{self, DataGrant, EpicenterMetadata, GrantState};
        use crate::home_dictionary::HomeSnapshot;

        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();

        std::fs::write(data.join("dictionary.txt"), "LocalWord\nfoo -> LocalFoo\n").unwrap();
        std::fs::write(
            data.join("home-dictionary.json"),
            serde_json::to_vec(&HomeSnapshot {
                home: "https://home.example".into(),
                cleanup_prompt: None,
                dictionary: Some("HomeWord\nfoo -> HomeFoo\nhomeonly -> HomeOnly".into()),
            })
            .unwrap(),
        )
        .unwrap();

        let mut meta = EpicenterMetadata {
            account_id: "acct_1".into(),
            label: "Mac".into(),
            intelligence: None,
            data: Some(DataGrant {
                grant_id: "gr_1".into(),
                capability: "records:preferences".into(),
                state: GrantState::Active,
            }),
        };
        epicenter::save_metadata(data, Some(&meta)).unwrap();
        cloud_prefs::save(
            data,
            &CloudPrefs {
                account_id: "acct_1".into(),
                dictionary: Some("CloudWord\nfoo -> CloudFoo\ncloudonly -> CloudOnly".into()),
                cleanup_prompt: None,
            },
        )
        .unwrap();

        // Explicit Off: local only, ignores both Cloud and Home.
        let off = Dictionary::read_for(data, PreferencesSource::Off);
        assert_eq!(off.terms(), ["LocalWord"]);
        assert_eq!(
            off.replace("foo cloudonly homeonly"),
            "LocalFoo cloudonly homeonly"
        );

        // Explicit Home: Home + local (local wins ties), ignores Cloud.
        let with_home = Dictionary::read_for(data, PreferencesSource::Home);
        assert_eq!(with_home.terms(), ["HomeWord", "LocalWord"]);
        assert_eq!(
            with_home.replace("foo cloudonly homeonly"),
            "LocalFoo cloudonly HomeOnly"
        );

        // Explicit Epicenter: Cloud + local (local wins ties), ignores Home.
        let with_cloud = Dictionary::read_for(data, PreferencesSource::Epicenter);
        assert_eq!(with_cloud.terms(), ["CloudWord", "LocalWord"]);
        assert_eq!(
            with_cloud.replace("foo cloudonly homeonly"),
            "LocalFoo CloudOnly homeonly"
        );

        // Revoking Cloud while preferences.source == Epicenter falls back to local ONLY —
        // Never reactivate a cached dictionary from your Epicenter implicitly.
        meta.data.as_mut().unwrap().state = GrantState::Revoked;
        epicenter::save_metadata(data, Some(&meta)).unwrap();
        let revoked = Dictionary::read_for(data, PreferencesSource::Epicenter);
        assert_eq!(revoked.terms(), ["LocalWord"]);
        assert_eq!(
            revoked.replace("foo cloudonly homeonly"),
            "LocalFoo cloudonly homeonly"
        );
    }
}
