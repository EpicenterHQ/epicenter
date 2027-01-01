//! The global shortcuts: keys that reach Whispering from any app.
//!
//! Rust decides which keys to hold, and holds them, with no window open:
//! the start/stop shortcut, and the cancel shortcut only while listening. It works them out again when
//! the app starts, when `settings_update` writes, and when the microphone
//! says whether there is something to cancel. Keys it could not hold are
//! tried again whenever what dictation needs is read (`needs.rs`). Nothing else reads the file
//! for them, so a shortcut edited there by hand waits for one of the first
//! two.
//!
//! Every press of one goes straight to the microphone (`Engine::key`),
//! which decides what it does; a release means nothing. Another app
//! holding the same keys leaves that one shortcut off and says so, never
//! the app.
//!
//! No window pauses them: while Settings reads a new shortcut from the
//! keyboard, pressing the old one still records, which shows in the pill
//! and Cancel throws away. What could not be held is one of the things
//! dictation still needs, which a window reads with the rest (`needs.rs`).
//!
//! The system holds and lets go of keys on the main thread, and
//! [`Shortcuts`] waits for it with its lock held. So nothing on the main
//! thread may call it once the app runs: a command that does is `async`,
//! and a debug build panics on a call that is not.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::ThreadId;

use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::microphone::Engine;
use crate::settings::Settings;

/// What a shortcut does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ShortcutName {
    /// Starts recording, and stops it.
    Toggle,
    /// Throws away the recording under way. Held only while it listens.
    Cancel,
}

/// Never reserve bare Escape outside a recording.
const ESCAPE: &str = "Escape";

/// The system's shortcut registration, which a test stands in for.
pub trait System: Send + Sync + 'static {
    /// Hold `keys` (`Alt+Space`) for `name`, sending each press to the
    /// microphone. An error is why they are not held, as a person
    /// reads it.
    fn hold(&self, name: ShortcutName, keys: &str) -> Result<(), String>;
    /// Let go of `keys`.
    fn let_go(&self, keys: &str) -> Result<(), String>;
}

/// Everything that decides which keys to hold.
#[derive(Default, Clone, PartialEq)]
struct Asked {
    /// `shortcut.toggle`; empty is off.
    toggle: String,
    cancel: String,
    /// Whether a cancel would throw something away now.
    cancellable: bool,
}

impl Asked {
    fn configure(&mut self, settings: &Settings) {
        self.toggle.clone_from(&settings.shortcut_toggle);
        self.cancel.clone_from(&settings.shortcut_cancel);
    }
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
        self.ask(|asked| asked.configure(settings));
    }

    /// The settings are now what `read` finds in the file, read while no
    /// other change to the shortcuts can land: of two writes at once, the
    /// shortcuts follow the file as the last to land left it, whichever
    /// holds last. A file that cannot be read changes nothing held.
    pub fn reread(&self, read: impl FnOnce() -> Result<Settings, String>) {
        self.ask(|asked| match read() {
            Ok(settings) => asked.configure(&settings),
            Err(why) => log::warn!("The shortcuts held are unchanged: {why}"),
        });
    }

    /// Whether a cancel would throw something away now: a recording is
    /// listening.
    pub fn cancellable(&self, on: bool) {
        self.ask(|asked| asked.cancellable = on);
    }

    /// Why each shortcut that could not be held was not, by name, as of
    /// the last try: keys the system refused, or Escape, which cancels.
    pub fn problems(&self) -> BTreeMap<ShortcutName, String> {
        self.lock().problems.clone()
    }

    /// Why each shortcut that cannot be held cannot, now: one that was
    /// not held is tried again first, so keys another app has let go of
    /// since are held from here and no longer a problem. With nothing
    /// wrong, the system is asked nothing.
    pub fn unheld(&self) -> BTreeMap<ShortcutName, String> {
        let mut now = self.lock();
        if !now.problems.is_empty() {
            self.hold(&mut now);
        }
        now.problems.clone()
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
        self.hold(&mut now);
    }

    /// Hold exactly what is asked: let go of what is no longer wanted, and
    /// try each shortcut that is wanted and not held.
    fn hold(&self, now: &mut Now) {
        let Now {
            asked,
            held,
            stuck,
            problems,
        } = now;
        let mut wanted: Vec<(ShortcutName, &str)> = Vec::new();
        let mut unheld = BTreeMap::new();
        if same(&asked.toggle, ESCAPE) {
            unheld.insert(
                ShortcutName::Toggle,
                "Escape cannot start a recording.".to_string(),
            );
        } else if !asked.toggle.is_empty() {
            wanted.push((ShortcutName::Toggle, &asked.toggle));
        }
        if asked.cancellable && !asked.cancel.is_empty() {
            // Hand-edited settings may bypass the validation on save. Stop wins.
            if wanted.iter().any(|(_, keys)| same(keys, &asked.cancel)) {
                unheld.insert(
                    ShortcutName::Cancel,
                    "Choose different keys for Cancel.".to_string(),
                );
            } else {
                wanted.push((ShortcutName::Cancel, &asked.cancel));
            }
        }
        *stuck = false;
        // Let go of every shortcut that is no longer wanted, or wanted with
        // other keys. One held with the same keys is left alone, so Escape
        // coming and going asks the system nothing about the other.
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
        *problems = unheld;
    }
}

/// Whether `a` and `b` are the same keys here, however each is written:
/// `CommandOrControl` is Command on a Mac and Control elsewhere, and the
/// order of modifiers does not matter.
pub(crate) fn same(a: &str, b: &str) -> bool {
    match (a.parse::<Shortcut>(), b.parse::<Shortcut>()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Only the foreground setup page can claim a single new take. The normal
/// global shortcut stays registered throughout, including when hidden.
#[derive(Default)]
pub struct Practice(Mutex<Option<String>>);

impl Practice {
    pub fn clear(&self) {
        self.0.lock().unwrap().take();
    }

    fn take(&self, focused: impl FnOnce() -> bool) -> Option<String> {
        let mut token = self.0.lock().unwrap();
        token.as_ref()?;
        if focused() {
            token.take()
        } else {
            None
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn shortcut_practice(practice: State<'_, Practice>, token: Option<String>) {
    *practice.0.lock().unwrap() = token;
}

pub const SHORTCUT_REVIEW: &str = "shortcut-review";

#[derive(Clone, serde::Serialize, specta::Type)]
pub struct ShortcutReview {
    token: String,
    result: Option<Result<crate::worker::Review, String>>,
}

/// A fresh ID ties a single practice page to this recording, including
/// when the page is replaced before transcription finishes.
fn pressed<R: Runtime>(app: &AppHandle<R>, name: ShortcutName) {
    let engine = app.state::<Engine>();
    if name != ShortcutName::Toggle
        || !matches!(engine.read(), crate::microphone::Microphone::Idle { .. })
    {
        return engine.key(name);
    }
    let Some(token) = app.state::<Practice>().take(|| {
        app.get_webview_window(crate::WINDOW).is_some_and(|window| {
            window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false)
        })
    }) else {
        return engine.key(name);
    };

    let reply = engine.practice();
    let app = app.clone();
    let _ = app.emit_to(
        crate::WINDOW,
        SHORTCUT_REVIEW,
        ShortcutReview {
            token: token.clone(),
            result: None,
        },
    );
    tauri::async_runtime::spawn(async move {
        let result = reply.await;
        let _ = app.emit_to(
            crate::WINDOW,
            SHORTCUT_REVIEW,
            ShortcutReview {
                token,
                result: Some(result),
            },
        );
    });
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
                // This runs on the main thread, and only sends. Letting
                // the keys go means nothing.
                if event.state == ShortcutState::Pressed {
                    pressed(app, name);
                }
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

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn only_the_foreground_guide_can_take_one_shortcut() {
        let practice = Practice(Mutex::new(Some("first".into())));
        assert_eq!(practice.take(|| false), None);
        assert_eq!(practice.take(|| true).as_deref(), Some("first"));
        assert_eq!(practice.take(|| true), None);
        *practice.0.lock().unwrap() = Some("second".into());
        practice.clear();
        assert_eq!(practice.take(|| true), None);
    }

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

    fn settings(toggle: &str) -> Settings {
        Settings {
            shortcut_toggle: toggle.to_string(),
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

        let (_, keyboard) = started(&settings("Alt+KeyA"));
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);

        let (shortcuts, keyboard) = started(&settings(""));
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
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA"));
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
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA"));
        *keyboard.stubborn.lock().unwrap() = true;
        shortcuts.settings(&settings("Alt+KeyB"));
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        assert_eq!(
            shortcuts.problems(),
            BTreeMap::from([(
                ShortcutName::Toggle,
                "Its old keys could not be let go.".to_string()
            )])
        );

        *keyboard.stubborn.lock().unwrap() = false;
        shortcuts.settings(&settings("Alt+KeyB"));
        assert_eq!(keyboard.held(), ["Alt+KeyB"]);
        assert!(shortcuts.problems().is_empty());
    }

    #[test]
    fn cancel_can_be_changed_and_disabled_without_changing_stop() {
        let mut config = settings("Alt+KeyA");
        config.shortcut_cancel = "Control+KeyB".into();
        let (shortcuts, keyboard) = started(&config);
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Control+KeyB"]);
        config.shortcut_cancel.clear();
        shortcuts.reread(|| Ok(config.clone()));
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        shortcuts.cancellable(false);
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        config.shortcut_cancel = config.shortcut_toggle.clone();
        shortcuts.settings(&config);
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Cancel]);
    }

    /// Only a hand edit writes Escape alone; the page refuses it.
    #[test]
    fn escape_as_a_shortcut_of_its_own_is_said_on_its_row_and_not_held() {
        let (shortcuts, keyboard) = started(&settings("Escape"));
        assert!(keyboard.held().is_empty());
        assert_eq!(
            shortcuts.problems(),
            BTreeMap::from([(
                ShortcutName::Toggle,
                "Escape cannot start a recording.".to_string()
            )])
        );
        // It still cancels a recording.
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Escape"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Toggle]);
        shortcuts.cancellable(false);
        assert!(keyboard.held().is_empty());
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
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA"));
        shortcuts.cancellable(true);
        keyboard.asked();

        // Escape stays held through it, so it still cancels the recording.
        shortcuts.settings(&settings("Alt+KeyB"));
        assert_eq!(keyboard.asked(), ["let go Alt+KeyA", "hold Alt+KeyB"]);
        assert_eq!(keyboard.held(), ["Alt+KeyB", "Escape"]);

        // A setting that is no shortcut, or the same again, asks nothing.
        shortcuts.settings(&Settings {
            output_sounds: true,
            ..settings("Alt+KeyB")
        });
        assert!(keyboard.asked().is_empty());

        shortcuts.settings(&settings(""));
        assert_eq!(keyboard.asked(), ["let go Alt+KeyB"]);
    }

    #[test]
    fn escape_is_held_only_while_a_cancel_would_do_something() {
        let (shortcuts, keyboard) = started(&settings("Alt+KeyA"));
        keyboard.asked();
        shortcuts.cancellable(true);
        // The other shortcut is not let go and held again.
        assert_eq!(keyboard.asked(), ["hold Escape"]);
        // Said again with every level the microphone hears.
        shortcuts.cancellable(true);
        assert!(keyboard.asked().is_empty());
        shortcuts.cancellable(false);
        assert_eq!(keyboard.asked(), ["let go Escape"]);
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
    }

    #[test]
    fn keys_the_system_refuses_are_said_and_tried_again() {
        let keyboard = Arc::new(Keyboard::default());
        keyboard.taken("Alt+KeyA", true);
        let shortcuts = Shortcuts::new(keyboard.clone(), Ok(settings("Alt+KeyA")));
        assert!(keyboard.held().is_empty());
        assert_eq!(problems(&shortcuts), [ShortcutName::Toggle]);

        // Escape comes and goes all the same, and the refused keys are
        // tried again: the other app has let them go by the recording's end.
        shortcuts.cancellable(true);
        assert_eq!(keyboard.held(), ["Escape"]);
        assert_eq!(problems(&shortcuts), [ShortcutName::Toggle]);
        keyboard.taken("Alt+KeyA", false);
        shortcuts.cancellable(false);
        assert_eq!(keyboard.held(), ["Alt+KeyA"]);
        assert!(shortcuts.problems().is_empty());
    }

    /// What dictation needs is read when the window comes to the front,
    /// which is when the other app may have let the keys go.
    #[test]
    fn reading_what_is_unheld_tries_refused_keys_again_and_nothing_else() {
        let keyboard = Arc::new(Keyboard::default());
        keyboard.taken("Alt+KeyA", true);
        let shortcuts = Shortcuts::new(keyboard.clone(), Ok(settings("Alt+KeyA")));
        keyboard.asked();
        assert_eq!(
            shortcuts.unheld().into_keys().collect::<Vec<_>>(),
            [ShortcutName::Toggle]
        );
        assert_eq!(keyboard.asked(), ["hold Alt+KeyA"]);

        shortcuts.cancellable(true);
        keyboard.asked();

        // The other app lets go: the next read holds them, and Escape,
        // held for the recording under way, is left alone.
        keyboard.taken("Alt+KeyA", false);
        assert!(shortcuts.unheld().is_empty());
        assert_eq!(keyboard.asked(), ["hold Alt+KeyA"]);
        assert_eq!(keyboard.held(), ["Alt+KeyA", "Escape"]);
        // With nothing wrong, a read asks the system nothing.
        assert!(shortcuts.unheld().is_empty());
        assert!(keyboard.asked().is_empty());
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
