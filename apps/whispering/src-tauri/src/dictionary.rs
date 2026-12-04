//! The dictionary, `dictionary.txt`: words to spell as written, and
//! `heard -> written` replacements. Every transcription reads it here
//! (`servers.rs`, `local.rs`): its words go to the model as hints, and its
//! replacements apply to the text that comes back. Cleanup reads it again
//! (`cleanup.rs`), so the cleanup model cannot undo a replacement.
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

use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

/// The dictionary's file in the app's data directory.
const FILE: &str = "dictionary.txt";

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
    /// Words to spell as written: the bare lines and each replacement's
    /// `written`, each once, in the order first met.
    hints: Vec<String>,
    replacements: Vec<Replacement>,
}

/// What a transcription answers: the model's own words, and those words
/// with the dictionary's replacements. Both are empty when no speech was
/// heard.
#[derive(Debug, PartialEq, Serialize, specta::Type)]
pub struct Transcript {
    /// What the model or the server wrote.
    pub original: String,
    /// `original` with the dictionary's replacements applied.
    pub text: String,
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
    /// The dictionary in `data`, the app's data directory. A file that is
    /// not there, or cannot be read, is an empty dictionary.
    pub fn read(data: &Path) -> Self {
        std::fs::read(data.join(FILE))
            .map(|bytes| Self::parse(&String::from_utf8_lossy(&bytes)))
            .unwrap_or_default()
    }

    /// The dictionary `text` holds, one entry per line.
    pub fn parse(text: &str) -> Self {
        let mut dictionary = Self::default();
        let hint = |word: &str, hints: &mut Vec<String>| {
            if !word.is_empty() && !hints.iter().any(|hint| hint == word) {
                hints.push(word.to_string());
            }
        };
        for line in text.split('\n') {
            let Some((heard, written)) = line.split_once("->") else {
                hint(line.trim_matches(is_space), &mut dictionary.hints);
                continue;
            };
            let heard = heard.trim_matches(is_space);
            let written = written.trim_matches(is_space);
            if heard.is_empty() {
                continue;
            }
            dictionary.replacements.push(Replacement {
                heard: heard.to_string(),
                written: written.to_string(),
            });
            hint(written, &mut dictionary.hints);
        }
        dictionary
    }

    /// The words to spell as written.
    pub fn hints(&self) -> &[String] {
        &self.hints
    }

    /// What goes to a transcription model as its prompt, or None when the
    /// dictionary has no words for it.
    pub fn hint_prompt(&self) -> Option<String> {
        (!self.hints.is_empty()).then(|| format!("{}.", self.hints.join(", ")))
    }

    /// What a model's `original` words become: themselves, and with the
    /// replacements applied.
    pub fn transcript(&self, original: String) -> Transcript {
        let text = if original.is_empty() {
            String::new()
        } else {
            self.replace(&original)
        };
        Transcript { original, text }
    }

    /// `text` with every replacement applied in one pass, so a written word
    /// is never replaced again. The longest `heard` wins where two overlap.
    /// A deletion takes a comma after it, and the spacing is tidied.
    pub fn replace(&self, text: &str) -> String {
        if self.replacements.is_empty() {
            return text.to_string();
        }
        // Each `heard` once, in lower case; a later line for the same words
        // replaces what an earlier one wrote.
        let mut by_heard: Vec<(String, &str)> = Vec::new();
        for Replacement { heard, written } in &self.replacements {
            let heard = heard.to_lowercase();
            match by_heard.iter_mut().find(|(known, _)| *known == heard) {
                Some(known) => known.1 = written,
                None => by_heard.push((heard, written)),
            }
        }
        // Length as UTF-16 counts it, the measure this order has always used.
        by_heard.sort_by_key(|(heard, _)| std::cmp::Reverse(heard.encode_utf16().count()));
        let heard_at_start: Vec<(Regex, &str, &str)> = by_heard
            .iter()
            .filter_map(|(heard, written)| {
                let pattern = Regex::new(&format!(r"\A(?i:{})", regex::escape(heard))).ok()?;
                Some((pattern, heard.as_str(), *written))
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
            if !written.is_empty() {
                replaced.push_str(written);
                if comma {
                    replaced.push(',');
                }
            }
            at += said.len() + usize::from(comma);
        }
        tidy(&replaced)
    }
}

/// `text` with the spacing a deletion leaves behind put right: one space
/// between words, none before punctuation, and no line that starts with a
/// space or a comma.
fn tidy(text: &str) -> String {
    static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t]{2,}").unwrap());
    static BEFORE_A_MARK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[ \t]+([,.!?;:])").unwrap());
    static LINE_START: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?mR)^[ \t,]+").unwrap());
    let text = SPACES.replace_all(text, " ");
    let text = BEFORE_A_MARK.replace_all(&text, "$1");
    let text = LINE_START.replace_all(&text, "");
    text.trim_matches(is_space).to_string()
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
    fn reads_hints_replacements_and_deletions_skipping_blank_lines() {
        assert_eq!(
            Dictionary::parse(
                "Epicenter\n\nwhisper ring -> Whispering\num ->\n  Tauri  \nepic center -> Epicenter\n"
            ),
            Dictionary {
                hints: ["Epicenter", "Whispering", "Tauri"].map(String::from).to_vec(),
                replacements: vec![
                    replacement("whisper ring", "Whispering"),
                    replacement("um", ""),
                    replacement("epic center", "Epicenter"),
                ],
            }
        );
    }

    #[test]
    fn ignores_a_replacement_with_nothing_heard() {
        assert_eq!(Dictionary::parse(" -> Whispering"), Dictionary::default());
    }

    #[test]
    fn reads_a_file_saved_with_a_byte_order_mark_and_windows_line_ends() {
        assert_eq!(
            Dictionary::parse("\u{feff}Epicenter\r\num ->\r\n"),
            Dictionary {
                hints: vec!["Epicenter".to_string()],
                replacements: vec![replacement("um", "")],
            }
        );
    }

    #[test]
    fn a_missing_file_is_an_empty_dictionary() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Dictionary::read(dir.path()), Dictionary::default());
        std::fs::write(dir.path().join(FILE), "Epicenter\n").unwrap();
        assert_eq!(Dictionary::read(dir.path()).hints(), ["Epicenter"]);
    }

    #[test]
    fn the_hints_go_as_one_sentence_or_not_at_all() {
        assert_eq!(
            Dictionary::parse("Epicenter\nwhisper ring -> Whispering").hint_prompt(),
            Some("Epicenter, Whispering.".to_string())
        );
        assert_eq!(Dictionary::parse("um ->").hint_prompt(), None);
    }

    fn words() -> Dictionary {
        Dictionary::parse(
            "whisper ring -> Whispering\nwhisper -> Whisper\num ->\nlike ->\nmy address -> 1 Main St",
        )
    }

    #[test]
    fn replaces_whole_words_in_any_case_the_longest_first() {
        assert_eq!(
            words().replace("I use Whisper Ring daily"),
            "I use Whispering daily"
        );
        assert_eq!(words().replace("a whisper"), "a Whisper");
    }

    #[test]
    fn leaves_a_match_inside_a_longer_word_alone() {
        assert_eq!(
            words().replace("whispered and drumming"),
            "whispered and drumming"
        );
        // A digit is part of a word too, on either side.
        assert_eq!(Dictionary::parse("b -> be").replace("b4 4b b"), "b4 4b be");
    }

    #[test]
    fn a_longer_match_that_runs_into_a_word_gives_way_to_a_shorter_one() {
        assert_eq!(words().replace("whisper ringing"), "Whisper ringing");
    }

    #[test]
    fn deletes_with_the_comma_after_it_and_tidies_the_spacing() {
        assert_eq!(
            words().replace("Um, so I, um, think so um."),
            "so I, think so."
        );
    }

    #[test]
    fn a_replacement_keeps_the_comma_after_it() {
        assert_eq!(
            words().replace("whisper ring, my address, done"),
            "Whispering, 1 Main St, done"
        );
    }

    #[test]
    fn a_deletion_at_the_start_of_a_later_line_leaves_no_gap() {
        assert_eq!(words().replace("one\num, two"), "one\ntwo");
    }

    #[test]
    fn expands_a_snippet() {
        assert_eq!(
            words().replace("send it to my address please"),
            "send it to 1 Main St please"
        );
    }

    #[test]
    fn never_replaces_what_it_wrote() {
        assert_eq!(Dictionary::parse("a -> b\nb -> c").replace("a b"), "b c");
    }

    #[test]
    fn a_later_line_for_the_same_words_wins() {
        assert_eq!(
            Dictionary::parse("Tory -> Tauri\ntory -> Torii").replace("use tory"),
            "use Torii"
        );
    }

    #[test]
    fn words_outside_ascii_match_in_any_case_and_as_whole_words() {
        let words = Dictionary::parse("écoute -> Écoute!\n東京 -> Tokyo");
        assert_eq!(words.replace("ÉCOUTE moi"), "Écoute! moi");
        assert_eq!(words.replace("réécoute"), "réécoute");
        assert_eq!(words.replace("東京都"), "東京都");
        assert_eq!(words.replace("to 東京."), "to Tokyo.");
    }

    #[test]
    fn marks_in_what_is_heard_are_plain_text() {
        assert_eq!(
            Dictionary::parse("c++ -> C++\n(sic) ->").replace("I write c++ (sic) daily"),
            "I write C++ daily"
        );
    }

    #[test]
    fn an_empty_dictionary_changes_nothing_not_even_the_spacing() {
        assert_eq!(Dictionary::default().replace(" a  b "), " a  b ");
    }

    #[test]
    fn a_transcript_holds_the_models_words_and_the_replaced_ones() {
        assert_eq!(
            words().transcript("um, hello".to_string()),
            Transcript {
                original: "um, hello".to_string(),
                text: "hello".to_string()
            }
        );
        assert_eq!(
            words().transcript(String::new()),
            Transcript {
                original: String::new(),
                text: String::new()
            }
        );
    }
}
