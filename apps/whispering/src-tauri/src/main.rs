//! Whispering's desktop window. Recordings live in `recordings/` in the
//! app's local data directory, which the person cannot move: the native
//! recorder writes `<id>.webm` there from the first second, and
//! `recordings.rs` writes the note `<id>.md` beside it, as the one reader
//! and writer of notes. The page's own file calls check the file system
//! scope, which allows only that directory. A second launch
//! focuses the open window, so the app is the directory's one writer.
//!
//! Rust holds the microphone (`microphone.rs`): a press opens it and
//! records, and the next hands the recording to the worker, which finishes
//! it here (`worker.rs`), one at a time and oldest first: it transcribes with the
//! person's server (`servers.rs`, the API key from the Keychain in
//! `keys.rs`) or a model on this computer (`local.rs`), applies the
//! dictionary (`dictionary.rs`), cleans up (`cleanup.rs`), delivers, and
//! writes the note. It is the one owner of `recordings/`. The settings are defined,
//! read and written here and nowhere else (`settings.rs`). The global shortcuts the page
//! names reach the microphone from any app (`shortcuts.rs`). A second, small window floats the
//! pill over every app while a take is under way (`pill.rs`). An audio
//! file named by its absolute path (`audio.rs`) is transcribed by the same
//! worker for the `whispering` command. From a terminal, the same
//! program runs an action in the open app and prints its answer (`cli.rs`),
//! through a socket file the page listens on (`outside.rs`).

// Keeps a console window from opening beside the app in a Windows release build.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod autostart;
mod cleanup;
mod cli;
mod dictionary;
mod files;
mod keys;
mod local;
mod media;
mod microphone;
mod outside;
mod paste;
mod pill;
mod recordings;
mod servers;
mod settings;
mod shortcuts;
mod worker;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_fs::FsExt;

/// The window's label, which its capability selects.
pub(crate) const WINDOW: &str = "main";

fn main() {
    // A call answers and exits before the single-instance plugin can end
    // the second launch without printing anything.
    let context = tauri::generate_context!();
    let identifier = &context.config().identifier;
    match cli::parse(std::env::args().skip(1)) {
        Ok(cli::Asked::App) => {}
        Ok(cli::Asked::Call { action, input }) => {
            std::process::exit(cli::call(identifier, &action, input.as_deref()))
        }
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
        .plugin(tauri_plugin_single_instance::init(|app, _, _| focus(app)))
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![autostart::HIDDEN]),
        ))
        .manage(shortcuts::Held::default())
        .manage(outside::Outside::default())
        // A page that starts loading, as on a reload, can answer nothing it
        // was asked: its socket goes, and its callers are let go.
        .on_page_load(|webview, payload| {
            if webview.label() == WINDOW && payload.event() == PageLoadEvent::Started {
                webview.state::<outside::Outside>().page_gone();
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
            // page lives on in the hidden window, so a take under way goes
            // on. Elsewhere there is no Dock to bring it back from, so
            // closing the window quits, pill and all.
            if cfg!(target_os = "macos") {
                api.prevent_close();
                let _ = window.hide();
            } else {
                window.app_handle().exit(0);
            }
        })
        .plugin(tauri_plugin_epicenter_recorder::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_epicenter_transcription::init())
        .setup(|app| {
            start(app.handle())?;
            let worker = worker::start(app.handle())?;
            app.manage(microphone::start(app.handle(), worker)?);
            pill::open(app.handle())
                .map_err(|error| format!("The pill's window could not open: {error}"))?;
            Ok(())
        })
        .invoke_handler(commands.invoke_handler())
        .build(context)
        .expect("Whispering could not start");
    // On a Mac this exits without running C++ static finalizers, which can
    // race a model still loaded on the GPU (the transcription plugin's README).
    tauri_plugin_epicenter_transcription::run(app, |app, event| match event {
        tauri::RunEvent::Exit => {
            app.state::<outside::Outside>().page_gone();
            // A recording under way paused the music: it plays again.
            app.state::<microphone::Engine>().shutdown();
        }
        // A click on the Dock icon brings back a window that was closed.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => focus(app),
        _ => {}
    });
}

/// Make the data directory, allow it in the file system scope, then open
/// the window. The file system plugin's commands, which the page calls,
/// check that scope; the recorder records where Rust tells it. The asset protocol,
/// which the page's audio player streams from, may read `recordings/` only.
fn start<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let folder = files::recordings_dir(app)?;
    std::fs::create_dir_all(&folder)
        .map_err(|error| format!("{} could not be made: {error}", folder.display()))?;
    let data = folder.parent().unwrap_or(&folder).to_path_buf();
    app.fs_scope()
        .allow_directory(&data, true)
        .map_err(|error| format!("{} could not be opened: {error}", data.display()))?;
    app.asset_protocol_scope()
        .allow_directory(&folder, false)
        .map_err(|error| format!("{} could not be opened: {error}", folder.display()))?;
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
        .title("Whispering")
        // Opened by the system at login, it waits out of sight.
        .visible(!std::env::args().any(|arg| arg == autostart::HIDDEN))
        .inner_size(900.0, 720.0)
        .min_inner_size(400.0, 400.0)
        .build()
        .map_err(|error| format!("The window could not open: {error}"))?;
    Ok(())
}

/// Bring the open window forward, for a second launch.
fn focus<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Every command a window can call, and what the page shares with Rust as
/// types: the microphone's state and events, the note's `Recording`, the
/// `recordings-changed` event, cleanup's built-in prompt, and `Settings`
/// with its defaults. This one list is both what `main` registers and what
/// `src/lib/platform/bindings.gen.ts` is generated from, so a command cannot
/// be registered without being typed.
fn commands() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            files::files_read::<tauri::Wry>,
            files::files_size::<tauri::Wry>,
            files::files_reveal::<tauri::Wry>,
            worker::recordings_list,
            worker::recording_transcribe::<tauri::Wry>,
            worker::recording_edit,
            worker::recording_delete,
            worker::recordings_delete_older,
            worker::transcribe_file::<tauri::Wry>,
            keys::key_set::<tauri::Wry>,
            keys::key_exists::<tauri::Wry>,
            settings::settings_read::<tauri::Wry>,
            settings::settings_update::<tauri::Wry>,
            settings::settings_transcriber::<tauri::Wry>,
            pill::pill_show,
            shortcuts::shortcuts_set::<tauri::Wry>,
            autostart::autostart_enabled::<tauri::Wry>,
            autostart::autostart_set::<tauri::Wry>,
            microphone::microphone_read,
            microphone::microphone_toggle,
            microphone::microphone_cancel::<tauri::Wry>,
            paste::paste_allowed,
            paste::paste_ask::<tauri::Wry>,
            outside::outside_listen::<tauri::Wry>,
            outside::outside_send,
        ])
        .typ::<worker::RecordingChanged>()
        .typ::<microphone::Sound>()
        .typ::<microphone::PressOutcome>()
        .constant("RECORDINGS_CHANGED", worker::RECORDINGS_CHANGED)
        .constant("MICROPHONE", microphone::MICROPHONE)
        .constant("MICROPHONE_OUTCOME", microphone::MICROPHONE_OUTCOME)
        .constant("MICROPHONE_SOUND", microphone::MICROPHONE_SOUND)
        .constant("HEARD", microphone::HEARD)
        .constant("DEFAULT_CLEANUP_PROMPT", cleanup::DEFAULT_PROMPT)
        .constant("DEFAULT_SETTINGS", settings::Settings::default())
        .error_handling(tauri_specta::ErrorHandlingMode::DataError)
        // The two 64-bit numbers that cross are a folder's size in bytes and
        // a call's id, counted from one: both are JSON numbers on the wire
        // and far below where a JavaScript number loses whole values.
        .dangerously_cast_bigints_to_number()
}

/// The page's bindings, committed so the page typechecks without cargo.
#[cfg(any(debug_assertions, test))]
const BINDINGS: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../src/lib/platform/bindings.gen.ts"
);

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
            "apps/whispering/src/lib/platform/bindings.gen.ts is stale; start the app in debug or run `WHISPERING_WRITE_BINDINGS=1 cargo test -p whispering bindings`"
        );
    }
}
