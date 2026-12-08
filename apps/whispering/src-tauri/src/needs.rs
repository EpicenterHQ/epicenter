//! What dictation still needs before it works end to end: the one list of
//! what is missing now, for the main window and for start-up.
//!
//! Nothing here is stored. Each asking reads `settings.json` and asks the
//! system afresh ([`now`]), so the list cannot disagree with either: a model
//! removed in another app and a permission switched off in System Settings
//! are in the next answer, and a shortcut that was not held is tried again
//! first (`Shortcuts::unheld`), so keys another app has let go of are held
//! and gone from the list.
//!
//! The page words each need and links its fix (`needs.ts`); Rust only names
//! them. A settings file that cannot be read names no setting's need, since
//! nothing is known of what it asks for, and the window says that itself.

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

use crate::settings::{Provider, Settings, Transcriber};
use crate::shortcuts::{ShortcutName, Shortcuts};
use crate::{files, paste};

/// One thing missing. The page's words and fix links are keyed by `need`.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "need", rename_all = "camelCase")]
pub enum Need {
    /// The shortcut that starts and stops recording is not held, and why,
    /// as a person reads it: another app has the keys, say.
    Shortcut { reason: String },
    /// The system has refused the microphone. A person not yet asked has
    /// refused nothing: the first press asks them.
    Microphone,
    /// Transcription is on this computer and has no model to run: the one
    /// chosen is not downloaded, or none is chosen.
    Model,
    /// Transcription is a server's, and it has no address or names no model.
    Server,
    /// Paste at the cursor is on, and macOS has not allowed it.
    Accessibility,
}

/// What only the system knows, as [`missing`] is given it.
pub struct System<'a> {
    /// Why the shortcut is not held, when it is not.
    pub shortcut: Option<String>,
    /// Whether microphone access was refused, not merely never asked for.
    pub microphone_denied: bool,
    /// Whether the on-device model with this id is on this computer.
    pub downloaded: &'a dyn Fn(&str) -> bool,
    /// Whether a paste can land.
    pub paste_allowed: bool,
}

/// What `settings` and `system` leave missing, in the order a recording
/// meets them: the press, the microphone, the transcription, the paste.
pub fn missing(settings: Option<&Settings>, system: System<'_>) -> Vec<Need> {
    let mut needs = Vec::new();
    if let Some(reason) = system.shortcut {
        needs.push(Need::Shortcut { reason });
    }
    if system.microphone_denied {
        needs.push(Need::Microphone);
    }
    let Some(settings) = settings else {
        return needs;
    };
    match (settings.transcriber(), settings.transcription_provider) {
        (Some(Transcriber::Local { model }), _) if !(system.downloaded)(&model) => {
            needs.push(Need::Model);
        }
        (Some(_), _) => {}
        // Not filled in: each provider is missing its own thing.
        (None, Provider::Local) => needs.push(Need::Model),
        (None, Provider::Server) => needs.push(Need::Server),
    }
    if settings.output_paste && !system.paste_allowed {
        needs.push(Need::Accessibility);
    }
    needs
}

/// What is missing now. It reads a file, and tries again a shortcut that
/// was not held, which waits for the main thread: so it is called off it.
pub fn now<R: Runtime>(app: &AppHandle<R>) -> Vec<Need> {
    let settings = files::data_dir(app).and_then(|data| Settings::read(&data));
    let shortcut = app
        .try_state::<Shortcuts>()
        .and_then(|shortcuts| shortcuts.unheld().remove(&ShortcutName::Toggle));
    missing(
        settings.as_ref().ok(),
        System {
            shortcut,
            microphone_denied: tauri_plugin_epicenter_recorder::access_denied(),
            downloaded: &|model| {
                tauri_plugin_epicenter_transcription::installed_model_path(model).is_some()
            },
            paste_allowed: paste::allowed(),
        },
    )
}

/// What dictation still needs now; empty when everything is set.
#[tauri::command]
#[specta::specta]
pub async fn needs_list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<Need>, String> {
    files::blocking(move || Ok(now(&app))).await
}

/// Opened hidden at login, Whispering would say none of this: with
/// something missing, the main window is shown instead. Called once the
/// shortcuts are held, and it looks off the main thread, which may not ask
/// them.
pub fn show_if_any<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !now(&app).is_empty() {
            crate::main_show(app, None);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A system with nothing wrong.
    fn fine() -> System<'static> {
        System {
            shortcut: None,
            microphone_denied: false,
            downloaded: &|_| true,
            paste_allowed: true,
        }
    }

    fn server(base_url: &str, model: &str) -> Settings {
        Settings {
            transcription_provider: Provider::Server,
            transcription_server_base_url: base_url.to_string(),
            transcription_server_model: model.to_string(),
            ..Settings::default()
        }
    }

    #[test]
    fn a_fresh_install_needs_only_its_model() {
        let fresh = Settings::default();
        let nothing_downloaded = System {
            downloaded: &|_| false,
            // Paste is off, so what macOS allows is not asked about.
            paste_allowed: false,
            ..fine()
        };
        assert_eq!(missing(Some(&fresh), nothing_downloaded), [Need::Model]);
        assert_eq!(missing(Some(&fresh), fine()), []);
    }

    #[test]
    fn the_transcriber_in_use_is_the_only_one_asked_about() {
        // A server needs no model here, and a model needs no server.
        let filled = server("https://api.openai.com/v1", "whisper-1");
        let none_here = || System {
            downloaded: &|_| false,
            ..fine()
        };
        assert_eq!(missing(Some(&filled), none_here()), []);
        for unfilled in [server("", "whisper-1"), server("https://api.openai.com/v1", "")] {
            assert_eq!(missing(Some(&unfilled), none_here()), [Need::Server]);
        }
        // No model chosen is a model to choose, not a server to set.
        let unchosen = Settings {
            transcription_local_model: String::new(),
            ..Settings::default()
        };
        assert_eq!(missing(Some(&unchosen), fine()), [Need::Model]);
        let only_chosen = System {
            downloaded: &|model| model == "other",
            ..fine()
        };
        assert_eq!(
            missing(Some(&Settings::default()), only_chosen),
            [Need::Model]
        );
    }

    #[test]
    fn accessibility_is_needed_only_while_paste_is_on() {
        let refused = || System {
            paste_allowed: false,
            ..fine()
        };
        let pasting = Settings {
            output_paste: true,
            ..Settings::default()
        };
        assert_eq!(missing(Some(&pasting), refused()), [Need::Accessibility]);
        assert_eq!(missing(Some(&Settings::default()), refused()), []);
    }

    #[test]
    fn everything_missing_is_listed_in_the_order_a_recording_meets_it() {
        let reason = "Another app may be using them.".to_string();
        let nothing = || System {
            shortcut: Some(reason.clone()),
            microphone_denied: true,
            downloaded: &|_| false,
            paste_allowed: false,
        };
        let pasting = Settings {
            output_paste: true,
            ..Settings::default()
        };
        assert_eq!(
            missing(Some(&pasting), nothing()),
            [
                Need::Shortcut {
                    reason: reason.clone()
                },
                Need::Microphone,
                Need::Model,
                Need::Accessibility,
            ]
        );
        // Settings that cannot be read say nothing of what they ask for.
        assert_eq!(
            missing(None, nothing()),
            [Need::Shortcut { reason }, Need::Microphone]
        );
    }
}
