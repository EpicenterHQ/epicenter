//! Whispering's desktop window. Recordings live in `recordings/` in the
//! app's local data directory, which the person cannot move: the native
//! recorder writes `<id>.webm` there from the first second, and
//! `recordings.rs` writes the note `<id>.md` beside it, as the one reader
//! and writer of notes. The recorder and the page's own file calls check
//! the file system scope, which allows only that directory. A second launch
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

/// The window's label, which the capability selects.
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
        .invoke_handler(tauri::generate_handler![
            files::files_read,
            files::files_size,
            files::files_reveal,
            worker::recordings_list,
            worker::recording_transcribe,
            worker::recording_edit,
            worker::recording_delete,
            worker::recordings_delete_older,
            worker::transcribe_file,
            keys::key_set,
            keys::key_exists,
            settings::settings_read,
            settings::settings_update,
            settings::settings_transcriber,
            pill::pill_show,
            shortcuts::shortcuts_set,
            autostart::autostart_enabled,
            autostart::autostart_set,
            microphone::microphone_read,
            microphone::microphone_toggle,
            microphone::microphone_cancel,
            paste::paste_allowed,
            paste::paste_ask,
            outside::outside_listen,
            outside::outside_send
        ])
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

/// What the page shares with Rust as types: the microphone's commands,
/// state and events, the worker's commands, the
/// note's `Recording` and the `recordings-changed` event, cleanup's
/// built-in prompt, and the settings' commands, `Settings` and defaults. `src/lib/platform/bindings.gen.ts` is
/// generated from this builder; `main` registers the same commands with
/// every other.
#[cfg(test)]
fn specta_builder() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            worker::recordings_list,
            worker::recording_transcribe::<tauri::Wry>,
            worker::recording_edit,
            worker::recording_delete,
            worker::recordings_delete_older,
            worker::transcribe_file::<tauri::Wry>,
            settings::settings_read::<tauri::Wry>,
            settings::settings_update::<tauri::Wry>,
            settings::settings_transcriber::<tauri::Wry>,
            microphone::microphone_read,
            microphone::microphone_toggle,
            microphone::microphone_cancel::<tauri::Wry>,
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
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    /// The comma-separated items between `open` and the next `]` in `source`.
    fn listed<'a>(source: &'a str, open: &str) -> impl Iterator<Item = &'a str> {
        let from = source.find(open).expect("the list is there") + open.len();
        let to = from + source[from..].find(']').expect("the list ends");
        source[from..to]
            .split(',')
            .map(str::trim)
            .filter(|item| !item.is_empty())
    }

    /// A window can call a command only when `main` registers it, `build.rs`
    /// declares it and a capability allows it, and one in the generated
    /// bindings must be among them. One missing, and the call is refused
    /// when the app runs, which no other test sees.
    #[test]
    fn every_command_is_registered_declared_and_allowed() {
        let registered: BTreeSet<String> = listed(include_str!("main.rs"), "generate_handler![")
            .map(|path| path.rsplit("::").next().unwrap().to_string())
            .collect();
        let declared: BTreeSet<String> = listed(include_str!("../build.rs"), ".commands(&[")
            .map(|name| name.trim_matches('"').to_string())
            .collect();
        let capabilities = concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities");
        let allowed: BTreeSet<String> = std::fs::read_dir(capabilities)
            .unwrap()
            .flat_map(|file| {
                let capability: serde_json::Value =
                    serde_json::from_slice(&std::fs::read(file.unwrap().path()).unwrap()).unwrap();
                capability["permissions"].as_array().unwrap().clone()
            })
            // The app's own permissions have no plugin's name before a colon.
            .filter_map(|permission| {
                Some(
                    permission
                        .as_str()?
                        .strip_prefix("allow-")?
                        .replace('-', "_"),
                )
            })
            .collect();
        // A command the page reaches through the generated bindings.
        let typed: BTreeSet<String> = listed(include_str!("main.rs"), "collect_commands![")
            .map(|path| {
                let name = path.split("::<").next().unwrap();
                name.rsplit("::").next().unwrap().to_string()
            })
            .collect();
        assert_eq!(registered, declared, "main.rs and build.rs");
        assert_eq!(registered, allowed, "main.rs and capabilities/");
        assert!(
            typed.is_subset(&registered),
            "a command in the bindings is not registered: {:?}",
            typed.difference(&registered).collect::<Vec<_>>()
        );
    }

    const BINDINGS: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../src/lib/platform/bindings.gen.ts"
    );

    /// Set `WHISPERING_WRITE_BINDINGS=1` to rewrite the committed bindings.
    #[test]
    fn the_committed_typescript_bindings_match_the_commands() {
        let generated =
            std::env::temp_dir().join(format!("whispering-bindings-{}.ts", std::process::id()));
        specta_builder()
            .export(specta_typescript::Typescript::default(), &generated)
            .expect("export the bindings");
        let fresh = std::fs::read_to_string(&generated).unwrap();
        // Specta leaves trailing whitespace in multiline unions. Generation and
        // freshness compare the same normalized text, ending in one newline.
        let fresh = fresh
            .lines()
            .map(str::trim_end)
            .collect::<Vec<_>>()
            .join("\n");
        let fresh = format!("{}\n", fresh.trim_end());
        let _ = std::fs::remove_file(&generated);
        if std::env::var_os("WHISPERING_WRITE_BINDINGS").is_some() {
            std::fs::write(BINDINGS, &fresh).unwrap();
        }
        let committed = std::fs::read_to_string(BINDINGS).unwrap_or_default();
        assert!(
            committed == fresh,
            "apps/whispering/src/lib/platform/bindings.gen.ts is stale; run `WHISPERING_WRITE_BINDINGS=1 cargo test -p whispering bindings`"
        );
    }
}
