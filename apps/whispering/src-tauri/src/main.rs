//! Whispering's desktop window. Recordings live in the app's local data
//! directory, which the person cannot move: the native recorder writes
//! `recordings/<id>.webm` from the first second. The worker saves its
//! outcome and transcripts in `whispering.sqlite` through `recordings.rs`.
//! The page asks through the commands here
//! and plays a recording through the asset protocol. A second launch
//! focuses the open window, so the app is the directory's one writer.
//!
//! Rust holds the microphone (`microphone.rs`): a press opens it and
//! records, with a sound at each end (`sounds.rs`), and the next hands the
//! recording to the worker, which finishes
//! it here (`worker.rs`), one at a time and oldest first: it transcribes with the
//! person's server (`servers.rs`, the API key from the Keychain in
//! `keys.rs`) or a model on this computer (`local.rs`), cleans up
//! (`cleanup.rs`), applies the dictionary (`dictionary.rs`), delivers, writes
//! the outcome to the library and leaves the audio in place. The settings are defined,
//! read and written here and nowhere else (`settings.rs`). The global shortcuts they
//! name are held here too, and reach the microphone from any app (`shortcuts.rs`). What dictation
//! still needs is worked out here, for the window and for a hidden start (`needs.rs`). A second, small window floats the
//! pill over every app while a recording is under way (`pill.rs`). From a terminal, the same
//! program runs an action in the open app and prints its answer (`cli.rs`),
//! through a socket file Rust answers itself (`outside.rs`), whatever the
//! windows are doing.

// Keeps a console window from opening beside the app in a Windows release build.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod autostart;
mod cleanup;
mod cli;
mod cloud_prefs;
mod dictionary;
mod epicenter;
mod files;
mod home_dictionary;
mod keys;
mod local;
mod logs;
mod media;
mod microphone;
mod needs;
mod outside;
mod paste;
mod pill;
mod recordings;
mod servers;
mod settings;
mod shortcuts;
mod sounds;
mod updates;
mod worker;

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};

/// The window's label, which its capability selects.
pub(crate) const WINDOW: &str = "main";
const MAIN_NAVIGATE: &str = "main-navigate";

fn main() {
    // A call answers and exits before the single-instance plugin can end
    // the second launch without printing anything.
    let context = tauri::generate_context!();
    let identifier = &context.config().identifier;
    match cli::parse(std::env::args().skip(1)) {
        Ok(cli::Asked::App) => {}
        Ok(cli::Asked::Help) => {
            println!("{}", cli::HELP);
            return;
        }
        Ok(cli::Asked::Call(action)) => std::process::exit(cli::call(identifier, &action)),
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(2)
        }
    }
    let commands = commands();
    // A debug start rewrites the page's bindings, so a command changed here
    // is typed there by the time the page calls it.
    #[cfg(debug_assertions)]
    if let Err(error) = bindings(&commands).and_then(|fresh| write_bindings(&fresh)) {
        eprintln!("{BINDINGS} could not be written: {error}");
    }
    let builder = tauri::Builder::default();
    // The pill's window is a panel that never activates the app.
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    let app = builder
        // First, so a second launch stops before anything else starts.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            main_show(app.clone(), None)
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![autostart::HIDDEN]),
        ))
        .manage(shortcuts::Practice::default())
        .on_page_load(|webview, _| {
            if webview.label() == WINDOW {
                webview.state::<shortcuts::Practice>().clear();
            }
        })
        .on_window_event(|window, event| {
            if window.label() != WINDOW {
                return;
            }
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            // On a Mac, closing the window leaves the app in the Dock with
            // its shortcuts working, as closing a window does there. The
            // page lives on in the hidden window, so a recording under way
            // goes on. Elsewhere there is no Dock to bring it back from, so
            // closing the window quits, pill and all.
            if cfg!(target_os = "macos") {
                api.prevent_close();
                let _ = window.hide();
            } else {
                api.prevent_close();
                window.app_handle().exit(0);
            }
        })
        .plugin(tauri_plugin_epicenter_recorder::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_epicenter_transcription::init())
        .setup(|app| {
            start(app.handle())?;
            app.manage(epicenter::EpicenterAuth::new());
            let worker = worker::start(app.handle())?;
            let data = files::data_dir(app.handle())?;
            let startup_settings = settings::Settings::read(&data);
            if startup_settings
                .as_ref()
                .is_ok_and(|s| s.preferences_source == settings::PreferencesSource::Epicenter)
                && epicenter::is_data_active(&data)
            {
                cloud_prefs::refresh_best_effort(app.handle().clone());
            }
            if startup_settings
                .as_ref()
                .is_ok_and(|s| s.preferences_source == settings::PreferencesSource::Home)
            {
                home_dictionary::refresh_best_effort(data.clone());
            }
            // Held from here, before any window has loaded a page. This is
            // the main thread's one call to them.
            let shortcuts = shortcuts::start(app.handle(), startup_settings);
            app.manage(shortcuts.clone());
            // Out of sight, it could not say what dictation still needs: a
            // shortcut another app holds would leave it deaf with no sign.
            if starts_hidden() {
                needs::show_if_any(app.handle());
            }
            let engine = microphone::start(app.handle(), worker, shortcuts)?;
            app.manage(engine.clone());
            // The app is no worse for a socket that cannot be bound: only
            // the `whispering` command goes without.
            if let Err(why) = outside::open(&app.config().identifier, engine) {
                log::warn!("The whispering command cannot reach this app: {why}");
            }
            pill::open(app.handle())
                .map_err(|error| format!("The pill's window could not open: {error}"))?;
            Ok(())
        })
        .invoke_handler(commands.invoke_handler())
        .build(context)
        .expect("Whispering could not start");
    // On a Mac this exits without running C++ static finalizers, which can
    // race a model still loaded on the GPU (the transcription plugin's README).
    tauri_plugin_epicenter_transcription::run(app, |app, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = &event {
            if app
                .try_state::<worker::Worker>()
                .is_some_and(|worker| worker.folder.has_unsaved())
            {
                api.prevent_exit();
                main_show(app.clone(), Some("/recordings?quit=blocked".into()));
            }
        }
        // A click on the Dock icon brings back a window that was closed.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            main_show(app.clone(), None);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

/// Make the data directory, then open the window. The asset protocol,
/// which the page's audio player streams from, may read `recordings/` only.
fn start<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let folder = files::recordings_dir(app)?;
    std::fs::create_dir_all(&folder)
        .map_err(|error| format!("{} could not be made: {error}", folder.display()))?;
    let data = folder.parent().unwrap_or(&folder).to_path_buf();
    // From here on, what is only logged is in `whispering.log` there.
    logs::start(&data);
    app.asset_protocol_scope()
        .allow_directory(&folder, false)
        .map_err(|error| format!("{} could not be opened: {error}", folder.display()))?;
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
        .title("Whispering")
        // Opened by the system at login, it waits out of sight.
        .visible(!starts_hidden())
        .inner_size(900.0, 720.0)
        .min_inner_size(400.0, 400.0)
        .build()
        .map_err(|error| format!("The window could not open: {error}"))?;
    Ok(())
}

/// Whether the system opened Whispering at login, to wait with its window
/// hidden.
fn starts_hidden() -> bool {
    std::env::args().any(|arg| arg == autostart::HIDDEN)
}

/// Whether `href` is a path in this app: one `/`, so no other site or scheme.
fn is_route(href: &str) -> bool {
    href.starts_with('/') && !href.starts_with("//")
}

/// Bring the main window forward and pass it the pill's route when given.
/// The window follows the route, so one that is no path here is dropped.
#[tauri::command]
#[specta::specta]
fn main_show<R: Runtime>(app: AppHandle<R>, href: Option<String>) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(href) = href.filter(|href| is_route(href)) {
            let _ = app.emit_to(WINDOW, MAIN_NAVIGATE, href);
        }
    }
}

/// Every command a window can call, and what the page shares with Rust as
/// types: the microphone's state and event, the saved
/// recording outcome, the `recordings-changed` event, cleanup's built-in prompt,
/// and `Settings` with its defaults. This one list is both what `main` registers and what
/// `src/lib/bindings.gen.ts` is generated from, so a command cannot
/// be registered without being typed.
fn commands() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            epicenter::epicenter_status::<tauri::Wry>,
            epicenter::epicenter_connect::<tauri::Wry>,
            epicenter::epicenter_cancel::<tauri::Wry>,
            epicenter::epicenter_disconnect::<tauri::Wry>,
            cloud_prefs::cloud_prefs_snapshot::<tauri::Wry>,
            cloud_prefs::cloud_prefs_refresh::<tauri::Wry>,
            cloud_prefs::cloud_prefs_save::<tauri::Wry>,
            home_dictionary::home_snapshot::<tauri::Wry>,
            home_dictionary::home_update::<tauri::Wry>,
            files::text_file_read::<tauri::Wry>,
            files::text_file_write::<tauri::Wry>,
            files::text_file_delete::<tauri::Wry>,
            files::recordings_size::<tauri::Wry>,
            files::files_legacy::<tauri::Wry>,
            files::files_reveal::<tauri::Wry>,
            worker::recordings_list,
            worker::recordings_count,
            worker::unsaved_list,
            worker::unsaved_resolve::<tauri::Wry>,
            worker::recording_copy_latest::<tauri::Wry>,
            worker::recordings_transcribe,
            worker::recording_reveal,
            worker::recording_correct,
            worker::recordings_delete,
            worker::recordings_delete_older,
            worker::recordings_count_older,
            keys::key_set::<tauri::Wry>,
            keys::key_exists::<tauri::Wry>,
            settings::settings_read::<tauri::Wry>,
            settings::settings_update::<tauri::Wry>,
            settings::settings_transcriber::<tauri::Wry>,
            pill::pill_show,
            main_show::<tauri::Wry>,
            needs::needs_list::<tauri::Wry>,
            updates::update::<tauri::Wry>,
            autostart::autostart_enabled::<tauri::Wry>,
            autostart::autostart_set::<tauri::Wry>,
            microphone::microphone_pending,
            microphone::microphone_request::<tauri::Wry>,
            microphone::microphone_practice,
            shortcuts::shortcut_practice,
            microphone::microphone_read,
            microphone::microphone_press,
            microphone::microphone_allow::<tauri::Wry>,
            paste::paste_ask::<tauri::Wry>,
        ])
        .typ::<local::LivePreview>()
        .constant("LIVE_PREVIEW", local::LIVE_PREVIEW)
        .typ::<shortcuts::ShortcutReview>()
        .constant("SHORTCUT_REVIEW", shortcuts::SHORTCUT_REVIEW)
        .typ::<worker::RecordingChanged>()
        .constant("UNSAVED_RESOLVED", worker::UNSAVED_RESOLVED)
        .constant("RECORDINGS_CHANGED", worker::RECORDINGS_CHANGED)
        .constant("EPICENTER_AUTH_CHANGED", epicenter::EPICENTER_AUTH_CHANGED)
        .constant("CLOUD_PREFS_CHANGED", cloud_prefs::CLOUD_PREFS_CHANGED)
        .constant("MICROPHONE", microphone::MICROPHONE)
        .constant("HEARD", microphone::HEARD)
        .constant("MAIN_NAVIGATE", MAIN_NAVIGATE)
        .constant("DEFAULT_CLEANUP_PROMPT", cleanup::DEFAULT_PROMPT)
        .constant("DEFAULT_SETTINGS", settings::Settings::default())
        .error_handling(tauri_specta::ErrorHandlingMode::DataError)
        // Folder sizes and timestamps fit exactly in a JavaScript number.
        .dangerously_cast_bigints_to_number()
}

/// The page's bindings, committed so the page typechecks without cargo.
#[cfg(any(debug_assertions, test))]
const BINDINGS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/bindings.gen.ts");

/// The text of the bindings for `commands`.
#[cfg(any(debug_assertions, test))]
fn bindings(commands: &tauri_specta::Builder<tauri::Wry>) -> Result<String, String> {
    let generated =
        std::env::temp_dir().join(format!("whispering-bindings-{}.ts", std::process::id()));
    commands
        .export(specta_typescript::Typescript::default(), &generated)
        .map_err(|error| error.to_string())?;
    let fresh = std::fs::read_to_string(&generated).map_err(|error| error.to_string())?;
    let _ = std::fs::remove_file(&generated);
    // Specta leaves trailing whitespace in multiline unions. The file ends
    // in one newline.
    let fresh = fresh
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n");
    Ok(format!("{}\n", fresh.trim_end()))
}

/// Write the committed bindings, unless they already read `fresh`: a file
/// rewritten with the same text would still reload the page in `tauri dev`.
#[cfg(any(debug_assertions, test))]
fn write_bindings(fresh: &str) -> Result<(), String> {
    if std::fs::read_to_string(BINDINGS).is_ok_and(|committed| committed == fresh) {
        return Ok(());
    }
    std::fs::write(BINDINGS, fresh).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_is_sent_only_a_path_in_this_app() {
        assert!(is_route("/recordings?id=a"));
        for href in [
            "",
            "recordings",
            "//example.com",
            "https://example.com",
            "javascript:alert(1)",
        ] {
            assert!(!is_route(href), "{href}");
        }
    }

    /// CI typechecks the page without cargo, so the committed bindings must
    /// be the ones every command generates. Starting the app in debug, or
    /// `WHISPERING_WRITE_BINDINGS=1` here, rewrites them.
    #[test]
    fn the_committed_typescript_bindings_match_the_commands() {
        let fresh = bindings(&commands()).expect("export the bindings");
        if std::env::var_os("WHISPERING_WRITE_BINDINGS").is_some() {
            write_bindings(&fresh).unwrap();
        }
        let committed = std::fs::read_to_string(BINDINGS).unwrap_or_default();
        assert!(
            committed == fresh,
            "apps/whispering/src/lib/bindings.gen.ts is stale; start the app in debug or run `WHISPERING_WRITE_BINDINGS=1 cargo test -p whispering bindings`"
        );
    }
}
