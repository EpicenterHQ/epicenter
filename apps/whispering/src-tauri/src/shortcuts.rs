//! The global shortcuts: keys that reach Whispering from any app.
//!
//! Rust decides which keys to hold, and holds them, with no window open:
//! the two the settings name (`shortcut.toggle`, `shortcut.hold`), and
//! Escape only while a cancel would throw something away, so that Escape
//! is every other app's the rest of the time. It works them out again when
//! the app starts, when `settings_update` writes, and when the microphone
//! says whether there is something to cancel. Nothing else reads the file
//! for them, so a shortcut edited there by hand waits for one of the first
//! two.
//!
//! Every press and release of one goes straight to the microphone
//! (`Engine::key`), which decides what it does; hold to talk is the release
//! as much as the press. Another app holding the same keys leaves that one
//! shortcut off and says so, never the app.
//!
//! A window only pauses them while it reads a new shortcut from the
//! keyboard (`shortcuts_pause`), and reads what could not be held
//! (`shortcuts_problems`).
//!
//! The system holds and lets go of keys on the main thread, and
//! [`Shortcuts`] waits for it with its lock held. So nothing on the main
//! thread may call it once the app runs: a command that does is `async`,
//! and a debug build panics on a call that is not.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::ThreadId;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::microphone::Engine;
use crate::settings::Settings;

/// What a shortcut does. The page's names are generated from these.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize, specta::Type,
)]
#[serde(rename_all = "camelCase")]
pub enum ShortcutName {
    /// Starts a take, and stops it.
    Toggle,
    /// Records while the keys are down.
    Hold,
    /// Throws away the take under way. Held only while one opens or records.
    Cancel,
}

/// The keys that cancel a take.
const ESCAPE: &str = "Escape";

/// The system's shortcut registration, which a test stands in for.
pub trait System: Send + Sync + 'static {
    /// Hold `keys` (`Alt+Space`) for `name`, sending each press and release
    /// to the microphone. An error is why they are not held, as a person
    /// reads it.
    fn hold(&self, name: ShortcutName, keys: &str) -> Result<(), String>;
    /// Let go of `keys`.
    fn let_go(&self, keys: &str) -> Result<(), String>;
}

/// Everything that decides which keys to hold.
#[derive(Default, Clone, PartialEq)]
struct Asked {
    /// `shortcut.toggle` and `shortcut.hold`; empty is off.
    toggle: String,
    hold: String,
    /// `shortcut.escapeCancels`.
    escape_cancels: bool,
    /// Whether a cancel would throw something away now.
    cancellable: bool,
    /// Whether a window is reading a new shortcut from the keyboard.
    paused: bool,
}

#[derive(Default)]
struct Now {
    asked: Asked,
    /// The shortcuts the system holds, each name with its keys.
    held: BTreeMap<ShortcutName, String>,
    /// Whether the system would not let go of keys that are not wanted.
    stuck: bool,
    /// Why each shortcut that is asked for and not held is not.
    problems: BTreeMap<ShortcutName, String>,
}

/// The shortcuts as the app holds them.
#[derive(Clone)]
pub struct Shortcuts {
    system: Arc<dyn System>,
    now: Arc<Mutex<Now>>,
    /// The main thread, once the app runs and it may no longer call this.
    main: Arc<OnceLock<ThreadId>>,
}

impl Shortcuts {
    /// Hold through `system` the shortcuts `settings` name. A settings file
    /// that cannot be read holds the defaults, as a recording then uses the
    /// default microphone: the keys still record, and that recording's note
    /// says the settings could not be read.
    pub fn new(system: Arc<dyn System>, settings: Result<Settings, String>) -> Self {
        let shortcuts = Self {
            system,
            now: Arc::default(),
            main: Arc::default(),
        };
        shortcuts.settings(&settings.unwrap_or_else(|why| {
            log::warn!("The default shortcuts are held: {why}");
            Settings::default()
        }));
        shortcuts
    }

    /// The settings are now `settings`.
    pub fn settings(&self, settings: &Settings) {
        self.ask(|asked| {
            asked.toggle.clone_from(&settings.shortcut_toggle);
            asked.hold.clone_from(&settings.shortcut_hold);
            asked.escape_cancels = settings.shortcut_escape_cancels;
        });
    }

    /// Whether a cancel would throw something away now: a recording is
    /// opening, and not given up on, or listening.
    pub fn cancellable(&self, on: bool) {
        self.ask(|asked| asked.cancellable = on);
    }

    /// Let every shortcut go while `on`, so a key press can be read as a
    /// new one.
    pub fn pause(&self, on: bool) {
        self.ask(|asked| asked.paused = on);
    }

    /// Why each shortcut that could not be held was not, by name.
    pub fn problems(&self) -> BTreeMap<ShortcutName, String> {
        self.lock().problems.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Now> {
        // Whoever has the lock may be waiting for the main thread.
        debug_assert!(
            self.main.get() != Some(&std::thread::current().id()),
            "the shortcuts were called on the main thread, which can wait on itself forever"
        );
        self.now
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Change what is asked, and hold exactly what that comes to. Asking
    /// for the same again does nothing, since the microphone says whether
    /// it can be cancelled twenty times a second, unless the system would
    /// not let go of keys last time: then it is asked again.
    fn ask(&self, change: impl FnOnce(&mut Asked)) {
        let mut now = self.lock();
        let before = now.asked.clone();
        change(&mut now.asked);
        if now.asked == before && !now.stuck {
            return;
        }
        let Now {
            asked,
            held,
            stuck,
            problems,
        } = &mut *now;
        let mut wanted: Vec<(ShortcutName, &str)> = Vec::new();
        let mut unheld = BTreeMap::new();
        if !asked.paused {
            // Escape cancels a take, so it cannot be a shortcut of its own:
            // held outside a take it would be taken from every other app,
            // and during one the system holds a key for one thing only.
            let cancels = |keys: &str| asked.escape_cancels && same(keys, ESCAPE);
            let escape = || "Escape cancels a take, so it cannot be this shortcut too.".to_string();
            if cancels(&asked.toggle) {
                unheld.insert(ShortcutName::Toggle, escape());
            } else if !asked.toggle.is_empty() {
                wanted.push((ShortcutName::Toggle, &asked.toggle));
            }
            if cancels(&asked.hold) {
                unheld.insert(ShortcutName::Hold, escape());
            } else if same(&asked.toggle, &asked.hold) {
                let why = "Start and stop already uses these keys.".to_string();
                unheld.insert(ShortcutName::Hold, why);
            } else if !asked.hold.is_empty() {
                wanted.push((ShortcutName::Hold, &asked.hold));
            }
            if asked.cancellable && asked.escape_cancels {
                wanted.push((ShortcutName::Cancel, ESCAPE));
            }
        }
        *stuck = false;
        // Let go of every shortcut that is no longer wanted, or wanted with
        // other keys. One held with the same keys is left alone: letting
        // keys go and holding them again loses a release under way, and
        // Escape comes and goes while hold to talk may be held down.
        held.retain(|name, keys| {
            if wanted.contains(&(*name, keys.as_str())) {
                return true;
            }
            match self.system.let_go(keys) {
                Ok(()) => false,
                // Still held by the system, so still listed: the next
                // call tries again, changed or not, and nothing holds it
                // a second time.
                Err(error) => {
                    log::warn!("The shortcut {keys} could not be let go: {error}");
                    *stuck = true;
                    true
                }
            }
        });
        // Each one not held is tried again at every change, so keys another
        // app held come back once that app lets them go.
        for (name, keys) in wanted {
            match held.get(&name) {
                Some(old) if old == keys => {}
                Some(_) => {
                    unheld.insert(name, "Its old keys could not be let go.".to_string());
                }
                None => match self.system.hold(name, keys) {
                    Ok(()) => {
                        held.insert(name, keys.to_string());
                    }
                    Err(why) => {
                        unheld.insert(name, why);
                    }
                },
            }
        }
        // Paused, nothing is held on purpose: what was wrong before still is.
        if !asked.paused {
            *problems = unheld;
        }
    }
}

/// Whether `a` and `b` are the same keys here, however each is written:
/// `CommandOrControl` is Command on a Mac and Control elsewhere, and the
/// order of modifiers does not matter.
fn same(a: &str, b: &str) -> bool {
    match (a.parse::<Shortcut>(), b.parse::<Shortcut>()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// The system's shortcuts in the app: the global shortcut plugin.
struct Desktop<R: Runtime>(AppHandle<R>);

impl<R: Runtime> System for Desktop<R> {
    fn hold(&self, name: ShortcutName, keys: &str) -> Result<(), String> {
        let shortcut = keys
            .parse::<Shortcut>()
            .map_err(|error| format!("{keys} is not a shortcut: {error}"))?;
        self.0
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _shortcut, event| {
                // This runs on the main thread, and only sends.
                app.state::<Engine>()
                    .key(name, event.state == ShortcutState::Pressed);
            })
            .map_err(|error| {
                log::warn!("The shortcut {keys} could not be held: {error}");
                "These keys could not be held. Another app may be using them.".to_string()
            })
    }

    fn let_go(&self, keys: &str) -> Result<(), String> {
        self.0
            .global_shortcut()
            .unregister(keys)
            .map_err(|error| error.to_string())
    }
}

/// Hold the shortcuts `settings` name, from here until the app quits.
/// Called on the main thread as the app starts, which is the last time
/// that thread may touch them.
pub fn start<R: Runtime>(app: &AppHandle<R>, settings: Result<Settings, String>) -> Shortcuts {
    let shortcuts = Shortcuts::new(Arc::new(Desktop(app.clone())), settings);
    let _ = shortcuts.main.set(std::thread::current().id());
    shortcuts
}

/// The main window's page loads again. A page that was reading a new
/// shortcut never says it has stopped, so the shortcuts resume here: off
/// this thread, which is the main one.
pub fn resume<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(shortcuts) = app.try_state::<Shortcuts>() {
            shortcuts.pause(false);
        }
    });
}

/// Let every shortcut go while `on`, so the window can read a key press as
/// a new one. A window that loads again resumes them ([`resume`]).
#[tauri::command]
#[specta::specta]
pub async fn shortcuts_pause(shortcuts: State<'_, Shortcuts>, on: bool) -> Result<(), String> {
    shortcuts.pause(on);
    Ok(())
}

/// Why each shortcut that could not be held was not, by name: keys the
/// system refused, or hold to talk set to the keys that start and stop.
#[tauri::command]
#[specta::specta]
pub async fn shortcuts_problems(
    shortcuts: State<'_, Shortcuts>,
) -> Result<BTreeMap<ShortcutName, String>, String> {
    Ok(shortcuts.problems())
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::BTreeSet;

    use super::*;

    /// The system with no keyboard: what it holds, the keys it refuses,
    /// and everything it was asked, in order.
    #[derive(Default)]
    pub(crate) struct Keyboard {
        held: Mutex<BTreeMap<String, ShortcutName>>,
        refuses: Mutex<BTreeSet<String>>,
        /// Whether it lets go of nothing.
        stubborn: Mutex<bool>,
        asked: Mutex<Vec<String>>,
    }

    impl Keyboard {
        /// The keys held now, in order.
        pub(crate) fn held(&self) -> Vec<String> {
            self.held.lock().unwrap().keys().cloned().collect()
        }

        /// What was asked since the last look.
        fn asked(&self) -> Vec<String> {
            std::mem::take(&mut *self.asked.lock().unwrap())
        }

        /// Whether another app holds `keys`.
        fn taken(&self, keys: &str, on: bool) {
            let mut refuses = self.refuses.lock().unwrap();
            if on {
                refuses.insert(keys.to_string());
            } else {
                refuses.remove(keys);
            }
        }
    }

    impl System for Keyboard {
        fn hold(&self, name: ShortcutName, keys: &str) -> Result<(), String> {
            self.asked.lock().unwrap().push(format!("hold {keys}"));
            let mut held = self.held.lock().unwrap();
            // As the system does, it refuses keys it already holds.
            if self.refuses.lock().unwrap().contains(keys) || held.contains_key(keys) {
                return Err("Another app may be using them.".to_string());
            }
            held.insert(keys.to_string(), name);
            Ok(())
        }

        fn let_go(&self, keys: &str) -> Result<(), String> {
            self.asked.lock().unwrap().push(format!("let go {keys}"));
            if *self.stubborn.lock().unwrap() {
                return Err("The system would not.".to_string());
            }
            match self.held.lock().unwrap().remove(keys) {
                Some(_) => Ok(()),
                None => Err(format!("{keys} is not held")),
            }
        }
    }

    fn settings(toggle: &str, hold: &str) -> Settings {
        Settings {
            shortcut_toggle: toggle.to_string(),
            shortcut_hold: hold.to_string(),
            ..Settings::default()
        }
    }

    /// The shortcuts over a keyboard that holds `settings`' keys.
    fn started(settings: &Settings) -> (Shortcuts, Arc<Keyboard>) {
        let keyboard = Arc::new(Keyboard::default());
        let shortcuts = Shortcuts::new(keyboard.clone(), Ok(settings.clone()));
        (shortcuts, keyboard)
    }

    fn escape(keyboard: &Keyboard) -> bool {
        keyboard.held().contains(&ESCAPE.to_string())
    }

    fn problems(shortcuts: &Shortcuts) -> Vec<ShortcutName> {
        shortcuts.problems().into_keys().collect()
    }

    #[test]
    fn startup_holds_what_the_settings_name_and_never_escape() {
        let (shortcuts, keyboard) = started(&Settings::default());
        assert_eq!(keyboard.held(), ["CommandOrControl+Shift+Semicolon"]);
        assert!(shortcuts.problems().is_empty());

        let (_, keyboard) = started(&settings("Alt+KeyA", "Alt+Space"));
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Alt+Space"]);

        let (shortcuts, keyboard) = started(&settings("", ""));
        assert!(keyboard.held().is_empty());
        assert!(shortcuts.problems().is_empty());
    }

    /// The keys still record, and that recording's note says why nothing
    /// was transcribed. Holding none would leave a press with no answer.
    #[test]
    fn a_settings_file_that_cannot_be_read_at_startup_holds_the_defaults() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("settings.json"), r#"{"shortcut.toggle": "#).unwrap();
        let unread = Settings::read(dir.path());
        assert!(unread.is_err());
        let keyboard = Arc::new(Keyboard::default());
        let shortcuts = Shortcuts::new(keyboard.clone(), unread);
        assert_eq!(keyboard.held(), ["CommandOrControl+Shift+Semicolon"]);
        assert!(shortcuts.problems().is_empty());
    }

    /// Held while idle, Escape would be taken from every other app.
    #[test]
    fn keys_the_system_would_not_let_go_are_asked_for_again_until_it_does() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", ""));
        shortcuts.cancellable(true);
        *keyboard.stubborn.lock().unwrap() = true;
        keyboard.asked();
        shortcuts.cancellable(false);
        assert_eq!(keyboard.asked(), ["let go Escape"]);
        assert!(escape(&keyboard));

        // Nothing asked for has changed, and it is tried again all the same.
        shortcuts.cancellable(false);
        assert_eq!(keyboard.asked(), ["let go Escape"]);
        // Wanted again, it is not held a second time.
        shortcuts.cancellable(true);
        assert!(keyboard.asked().is_empty());

        *keyboard.stubborn.lock().unwrap() = false;
        shortcuts.cancellable(false);
        assert_eq!(keyboard.asked(), ["let go Escape"]);
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        // Let go, so there is nothing left to try.
        shortcuts.cancellable(false);
        assert!(keyboard.asked().is_empty());
    }

    #[test]
    fn a_shortcut_whose_old_keys_are_not_let_go_says_so_and_changes_once_they_are() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", ""));
        *keyboard.stubborn.lock().unwrap() = true;
        shortcuts.settings(&settings("Alt+KeyB", ""));
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        assert_eq!(
            shortcuts.problems(),
            BTreeMap::from([(
                ShortcutName::Toggle,
                "Its old keys could not be let go.".to_string()
            )])
        );

        *keyboard.stubborn.lock().unwrap() = false;
        shortcuts.settings(&settings("Alt+KeyB", ""));
        assert_eq!(keyboard.held(), ["Alt+KeyB"]);
        assert!(shortcuts.problems().is_empty());
    }

    /// Only a hand edit writes Escape alone; the page refuses it.
    #[test]
    fn escape_as_a_shortcut_of_its_own_is_said_on_its_row_and_not_held() {
        let (shortcuts, keyboard) = started(&settings("Escape", "Alt+Space"));
        assert_eq!(keyboard.held(), ["Alt+Space"]);
        assert_eq!(
            shortcuts.problems(),
            BTreeMap::from([(
                ShortcutName::Toggle,
                "Escape cancels a take, so it cannot be this shortcut too.".to_string()
            )])
        );
        // It still cancels a take.
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Alt+Space", "Escape"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Toggle]);
        shortcuts.cancellable(false);

        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", "Escape"));
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Hold]);

        // With the setting off Escape cancels nothing, and is the person's to use.
        let (shortcuts, keyboard) = started(&Settings {
            shortcut_escape_cancels: false,
            ..settings("Escape", "")
        });
        assert_eq!(keyboard.held(), ["Escape"]);
        assert!(shortcuts.problems().is_empty());
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Escape"]);
    }

    #[test]
    fn a_page_that_loads_again_resumes_the_shortcuts_it_paused() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", ""));
        let app = tauri::test::mock_app();
        app.manage(shortcuts.clone());
        shortcuts.pause(true);
        assert!(keyboard.held().is_empty());
        resume(app.handle());
        crate::microphone::tests::eventually(|| keyboard.held() == ["Alt+KeyA"]);
    }

    /// The system does its work on the main thread, which the caller with
    /// the lock waits for: a call from that thread could wait forever.
    #[test]
    #[cfg(debug_assertions)]
    #[should_panic(expected = "called on the main thread")]
    fn a_call_on_the_main_thread_once_the_app_runs_panics_in_a_debug_build() {
        let (shortcuts, _) = started(&Settings::default());
        shortcuts.main.set(std::thread::current().id()).unwrap();
        shortcuts.problems();
    }

    #[test]
    fn a_settings_change_touches_only_the_shortcut_that_changed() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", "Alt+Space"));
        keyboard.asked();

        shortcuts.settings(&settings("Alt+KeyA", "Alt+KeyB"));
        assert_eq!(keyboard.asked(), ["let go Alt+Space", "hold Alt+KeyB"]);
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Alt+KeyB"]);

        // A setting that is no shortcut, or the same again, asks nothing.
        shortcuts.settings(&Settings {
            output_sounds: true,
            ..settings("Alt+KeyA", "Alt+KeyB")
        });
        assert!(keyboard.asked().is_empty());

        shortcuts.settings(&settings("Alt+KeyA", ""));
        assert_eq!(keyboard.asked(), ["let go Alt+KeyB"]);
    }

    #[test]
    fn escape_is_held_only_while_a_cancel_would_do_something() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", "Alt+Space"));
        keyboard.asked();
        shortcuts.cancellable(true);
        // Hold to talk may be down: its keys are not let go and held again.
        assert_eq!(keyboard.asked(), ["hold Escape"]);
        // Said again with every level the microphone hears.
        shortcuts.cancellable(true);
        assert!(keyboard.asked().is_empty());
        shortcuts.cancellable(false);
        assert_eq!(keyboard.asked(), ["let go Escape"]);
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Alt+Space"]);
    }

    #[test]
    fn the_setting_turns_escape_off_even_mid_take() {
        let off = Settings {
            shortcut_escape_cancels: false,
            ..Settings::default()
        };
        let (shortcuts, keyboard) = started(&off);
        shortcuts.cancellable(true);
        assert!(!keyboard.held().contains(&ESCAPE.to_string()));

        shortcuts.settings(&Settings::default());
        assert!(keyboard.held().contains(&ESCAPE.to_string()));
        shortcuts.settings(&off);
        assert!(!keyboard.held().contains(&ESCAPE.to_string()));
    }

    #[test]
    fn a_pause_lets_everything_go_and_a_resume_holds_what_is_asked_by_then() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA", "Alt+Space"));
        shortcuts.cancellable(true);
        shortcuts.pause(true);
        assert!(keyboard.held().is_empty());

        // The new keys are saved, and the take ends, while it is paused.
        shortcuts.settings(&settings("Alt+KeyB", "Alt+Space"));
        shortcuts.cancellable(false);
        assert!(keyboard.held().is_empty());

        shortcuts.pause(false);
        assert_eq!(keyboard.held(), ["Alt+KeyB", "Alt+Space"]);
    }

    #[test]
    fn a_pause_keeps_saying_what_was_wrong() {
        let (shortcuts, _) = started(&settings("Alt+KeyA", "Alt+KeyA"));
        shortcuts.pause(true);
        assert_eq!(problems(&shortcuts), [ShortcutName::Hold]);
    }

    #[test]
    fn keys_the_system_refuses_are_said_and_the_others_are_held() {
        let keyboard = Arc::new(Keyboard::default());
        keyboard.taken("Alt+KeyA", true);
        let shortcuts = Shortcuts::new(keyboard.clone(), Ok(settings("Alt+KeyA", "Alt+Space")));
        assert_eq!(keyboard.held(), ["Alt+Space"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Toggle]);

        // Escape comes and goes all the same, and the refused keys are
        // tried again: the other app has let them go by the take's end.
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Alt+Space", "Escape"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Toggle]);
        keyboard.taken("Alt+KeyA", false);
        shortcuts.cancellable(false);
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Alt+Space"]);
        assert!(shortcuts.problems().is_empty());
    }

    #[test]
    fn hold_set_to_the_keys_that_start_and_stop_is_said_and_not_held() {
        // The same keys, written in another order.
        let (shortcuts, keyboard) = started(&settings("Control+Shift+KeyD", "Shift+Control+KeyD"));
        assert_eq!(keyboard.asked(), ["hold Control+Shift+KeyD"]);
        assert_eq!(
            shortcuts.problems(),
            BTreeMap::from([(
                ShortcutName::Hold,
                "Start and stop already uses these keys.".to_string()
            )])
        );

        shortcuts.settings(&settings("Control+Shift+KeyD", "Alt+Space"));
        assert_eq!(keyboard.held(), ["Alt+Space", "Control+Shift+KeyD"]);
        assert!(shortcuts.problems().is_empty());
    }

    #[test]
    fn command_or_control_is_the_same_keys_as_the_one_it_means_here() {
        let here = if cfg!(target_os = "macos") {
            "Command+KeyD"
        } else {
            "Control+KeyD"
        };
        assert!(same("CommandOrControl+KeyD", here));
        assert!(!same("CommandOrControl+KeyD", "Alt+KeyD"));
        assert!(!same("", ""));
    }

    /// The defaults in `settings.rs`, and what the page writes for a key it
    /// reads from a key press (`shortcut.ts`).
    #[test]
    fn the_shortcuts_the_page_writes_parse() {
        for keys in [
            "CommandOrControl+Shift+Semicolon",
            "Alt+Space",
            "Control+Alt+Shift+Command+KeyA",
            "Command+Digit1",
            "Shift+F5",
            "Control+ArrowUp",
            "Alt+Backquote",
            ESCAPE,
        ] {
            assert!(keys.parse::<Shortcut>().is_ok(), "{keys} does not parse");
        }
    }
}
