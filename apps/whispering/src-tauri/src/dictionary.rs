//! The dictionary, `dictionary.txt`: words to spell as written, and
//! `heard -> written` replacements. The worker reads one dictionary per recording.
//! Its words guide recognition and cleanup. Its rules run once before delivery.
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

use crate::files::TextFile;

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
        let local = TextFile::Dictionary
            .read(data)
            .ok()
            .flatten()
            .unwrap_or_default();
        let home = crate::home_dictionary::load(data).ok().flatten();
        Self::compose(home.as_ref().map_or("", |s| s.text.as_str()), &local)
    }

    /// Filter shadowed rules before parsing so their discarded spellings
    /// cannot steer recognition or cleanup. Run the combined rules once.
    fn compose(home: &str, local: &str) -> Self {
        if home.is_empty() {
            return Self::parse(local);
        }
        let phrase = |line: &str| {
            line.split_once("->")
                .map(|(heard, _)| heard.trim_matches(is_space).to_lowercase())
        };
        let overrides: std::collections::HashSet<_> = local.lines().filter_map(phrase).collect();
        let mut combined = String::new();
        for line in home.lines() {
            if !phrase(line).is_some_and(|key| overrides.contains(&key)) {
                combined.push_str(line);
                combined.push('\n');
            }
        }
        combined.push_str(local);
        Self::parse(&combined)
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

    /// What goes to a transcription model as its prompt, or None when the
    /// dictionary has no words for it.
    pub fn hint_prompt(&self) -> Option<String> {
        (!self.hints.is_empty()).then(|| format!("{}.", self.hints.join(", ")))
    }

    pub fn terms(&self) -> &[String] {
        &self.hints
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
    fn reads_hints_replacements_and_deletions() {
        for (row, text, expected) in [
            (
                "skipping blank lines",
                "Epicenter\n\nwhisper ring -> Whispering\num ->\n  Tauri  \nepic center -> Epicenter\n",
                Dictionary {
                    hints: ["Epicenter", "Whispering", "Tauri"].map(String::from).to_vec(),
                    replacements: vec![
                        replacement("whisper ring", "Whispering"),
                        replacement("um", ""),
                        replacement("epic center", "Epicenter"),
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
    fn the_hints_go_as_one_sentence_or_not_at_all() {
        assert_eq!(
            Dictionary::parse("Epicenter\nwhisper ring -> Whispering").hint_prompt(),
            Some("Epicenter, Whispering.".to_string())
        );
        assert_eq!(Dictionary::parse("um ->").hint_prompt(), None);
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
}
