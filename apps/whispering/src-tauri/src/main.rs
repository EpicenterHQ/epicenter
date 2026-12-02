//! Whispering's desktop window. Recordings live in `recordings/` in the
//! app's local data directory, which the person cannot move: the native
//! recorder writes `<id>.webm` there from the first second, and the page
//! writes `<id>.md` beside it through `tauri-plugin-fs`. Both check the file
//! system scope, which allows only that directory. A second launch focuses
//! the open window, so the app is the directory's one writer.
//!
//! Requests to the person's servers run here too (`servers.rs`), with each
//! server's API key read from the Keychain (`keys.rs`), and the global shortcuts the page
//! names reach it from any app (`shortcuts.rs`). A second, small window floats the
//! pill over every app while a take is under way (`pill.rs`). A recording,
//! or an audio file named by its absolute path (`audio.rs`), can also be
//! transcribed on this computer (`local.rs`). From a terminal, the same
//! program runs an action in the open app and prints its answer (`cli.rs`),
//! through a socket file the page listens on (`outside.rs`).

// Keeps a console window from opening beside the app in a Windows release build.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod autostart;
mod cli;
mod files;
mod keys;
mod local;
mod media;
mod outside;
mod paste;
mod pill;
mod servers;
mod shortcuts;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_fs::FsExt;

/// The window's label, which the capability selects.
pub(crate) const WINDOW: &str = "main";

fn main() {
    // A call or `--transcribe-file` answers and exits here, before any
    // plugin starts: the single-instance plugin would end a second launch
    // with nothing printed (`cli.rs`).
    let context = tauri::generate_context!();
    let identifier = &context.config().identifier;
    match cli::parse(std::env::args().skip(1)) {
        Ok(cli::Asked::App) => {}
        Ok(cli::Asked::File(file)) => {
            tauri_plugin_epicenter_transcription::exit(cli::run(file, identifier))
        }
        Ok(cli::Asked::Call { action, input }) => tauri_plugin_epicenter_transcription::exit(
            cli::call(identifier, &action, input.as_deref()),
        ),
        Err(message) => {
            eprintln!("{message}");
            tauri_plugin_epicenter_transcription::exit(2)
        }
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
            pill::open(app.handle())
                .map_err(|error| format!("The pill's window could not open: {error}"))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            files::files_read,
            files::files_size,
            files::files_reveal,
            keys::key_set,
            keys::key_exists,
            servers::transcribe,
            servers::complete,
            local::transcribe_local,
            pill::pill_show,
            shortcuts::shortcuts_set,
            autostart::autostart_enabled,
            autostart::autostart_set,
            media::pause_playback,
            media::resume_playback,
            paste::paste_allowed,
            paste::paste_ask,
            paste::paste,
            outside::outside_listen,
            outside::outside_stop,
            outside::outside_send
        ])
        .build(context)
        .expect("Whispering could not start");
    // On a Mac this exits without running C++ static finalizers, which can
    // race a model still loaded on the GPU (the transcription plugin's README).
    tauri_plugin_epicenter_transcription::run(app, |app, event| {
        // A click on the Dock icon brings back a window that was closed.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            focus(app);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

/// Make the data directory, allow it in the file system scope, then open
/// the window. The recorder records into a folder the scope allows, and the
/// file system plugin's commands check the same scope. The asset protocol,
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
