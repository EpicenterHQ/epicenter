//! Whispering's microphone recorder, which writes each recording at its path
//! in the app's folder from the moment it starts and finishes it there at Stop.
//!
//! ```ignore
//! tauri::Builder::default()
//!     .plugin(tauri_plugin_epicenter_recorder::init())
//! ```
//!
//! A page lists the microphones with `inputs` and names one by the id it
//! answers, as a preference: one that is not connected is the system
//! default for now. `open_meter` reads a microphone's level without recording, until
//! `close_meter` or until the page is gone. The page opens no microphone of
//! its own, and records nothing.
//!
//! The host records, with plain functions and no commands. `allow` asks
//! macOS for microphone access (`permission.rs`) and waits for a person not
//! yet asked, for a host that times the device and not the person. `record`
//! asks too, creates the recording's file at
//! `recordings/<id>.webm` in the host's folder, never over a file there, and
//! encodes the microphone into it as Opus as it captures, writing it a
//! second at a time (`opus`, `webm`); `finish` finishes it in place and
//! answers its id and length. The plugin never deletes a recording's audio.
//! A recording cut off by a crash plays from its whole seconds as it is. The
//! plugin finishes the recording if the app exits. No window owns it, so no
//! page's reload or closing ends it. A recording adds no Close or Quit
//! warning.
//!
//! There is one recorder per host and at most one recording at a time; a
//! second `record` is refused `Busy`.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};

#[cfg(test)]
mod command_names;
#[cfg(test)]
use command_names::COMMANDS;
mod commands;
mod ended;
mod error;
mod meter;
mod opus;
mod permission;
mod rate;
mod recorder;
mod webm;

pub use ended::{EndedReason, RecordingSignal};
pub use error::RecorderError;
pub use recorder::{Signals, StoppedRecording};

const PLUGIN_NAME: &str = "epicenter-recorder";

/// The host's one recorder.
pub(crate) struct Recorders {
    recorder: Mutex<recorder::Recorder>,
    /// Asked before any microphone opens: [`permission::ensure_access`],
    /// which tests replace.
    pub(crate) access: fn() -> recorder::Result<()>,
}

impl Recorders {
    pub(crate) fn lock(&self) -> MutexGuard<'_, recorder::Recorder> {
        self.recorder
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Configures the plugin. `init` is `Builder::new().build()`.
pub struct Builder {
    access: fn() -> recorder::Result<()>,
}

impl Default for Builder {
    fn default() -> Self {
        Self {
            access: permission::ensure_access,
        }
    }
}

impl Builder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Answer microphone access with `access` instead of asking the system,
    /// so a test opens no prompt.
    #[cfg(test)]
    pub(crate) fn access(mut self, access: fn() -> recorder::Result<()>) -> Self {
        self.access = access;
        self
    }

    pub fn build<R: Runtime>(self) -> TauriPlugin<R> {
        let handler = specta_builder::<R>().invoke_handler();
        let access = self.access;
        tauri::plugin::Builder::new(PLUGIN_NAME)
            .invoke_handler(handler)
            .setup(move |app, _api| {
                app.manage(Recorders {
                    recorder: Mutex::new(recorder::Recorder::new()),
                    access,
                });
                Ok(())
            })
            .on_page_load(|webview, payload| {
                if payload.event() == PageLoadEvent::Started {
                    page_ended(webview.app_handle(), webview.label());
                }
            })
            .on_event(|app, event| match event {
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::Destroyed,
                    ..
                } => page_ended(app, label),
                // Finished, so the recording's file states its length.
                RunEvent::Exit => {
                    if let Some(recorders) = app.try_state::<Recorders>() {
                        recorders.lock().shutdown();
                    }
                }
                _ => {}
            })
            .build()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new().build()
}

/// The typed command contract. The TypeScript bindings in
/// `../recorder/src/native/bindings.gen.ts` are generated from this builder.
fn specta_builder<R: Runtime>() -> tauri_specta::Builder<R> {
    tauri_specta::Builder::<R>::new()
        .plugin_name(PLUGIN_NAME)
        .commands(tauri_specta::collect_commands![
            commands::inputs,
            commands::open_meter::<tauri::Wry>,
            commands::close_meter::<tauri::Wry>,
        ])
        .error_handling(tauri_specta::ErrorHandlingMode::DataError)
}

/// Ask the system for microphone access, as `record` and `open_meter` do
/// before they open anything, and answer `PermissionDenied` when it is off.
///
/// It blocks while a person not yet asked answers the system's prompt, so
/// call it off the main thread and off the async runtime. A host that
/// limits how long a device may take to open calls this first, and starts
/// its clock once it answers: a person reading the prompt is not a device
/// that will not open.
pub fn allow<R: Runtime>(app: &AppHandle<R>) -> Result<(), RecorderError> {
    (app.state::<Recorders>().access)()
}

/// Whether the system has refused this app the microphone, read without
/// asking. False for a person not yet asked: only their "no" is a refusal,
/// so a host can say access is off without prompting anyone at launch.
pub fn access_denied() -> bool {
    permission::denied()
}

/// Whether a request would show the system prompt. Never opens a device.
pub fn access_pending() -> bool {
    permission::pending()
}

/// Record `recordings/<id>.webm` in `folder` for the host, from the
/// microphone whose id is `device` when it is connected, else the system
/// default. An optional bounded preview receives mono 16 kHz PCM16 until
/// the reader falls behind or the recording ends. Its level arrives
/// on `signals` while it captures, and so does an ending nobody asked for;
/// `finish` then finishes what was captured, as it does any other.
///
/// It blocks while a person not yet asked answers the system's microphone
/// prompt, so call it off the main thread and off the async runtime. The
/// It is refused before anything opens when the id is not one plain name,
/// its audio is already there, `recordings/` is a link, microphone access
/// is off, no microphone is connected, or a recording is already held
/// or still opening (`Busy`). A device may never answer, and this then
/// never returns; a second call meanwhile is refused at once, `Busy`, "The
/// microphone is still not answering".
pub fn record<R: Runtime>(
    app: &AppHandle<R>,
    folder: &Path,
    id: &str,
    device: Option<&str>,
    signals: Signals,
    preview: Option<std::sync::mpsc::SyncSender<Vec<i16>>>,
) -> Result<(), RecorderError> {
    let recorders = app.state::<Recorders>();
    let path = commands::new_recording(folder, id)?;
    (recorders.access)()?;
    let on_ended_app = app.clone();
    // The lock is held to take the slot and to fill it, never while the
    // device opens: one that does not answer must not hold up a later
    // press, a meter, a page or the exit.
    recorders.lock().reserve()?;
    let opened = recorder::Recorder::open(
        device,
        path,
        id.to_string(),
        signals,
        preview,
        Arc::new(move |id: &str, reason| {
            commands::end_recording_capture(&on_ended_app, id, reason)
        }),
    );
    let held = recorders.lock().hold(opened);
    held
}

/// Finish the recording `record` started in place, at
/// `recordings/<id>.webm`, and answer its id and how long it plays. It
/// writes the last second, the Cues and the length, the same few
/// milliseconds for a recording of any length, and works the same after the
/// capture ended on its own. A recording that could not be written to its
/// end is left as it is, and the answer is `Failed`.
pub fn finish<R: Runtime>(app: &AppHandle<R>) -> Result<StoppedRecording, RecorderError> {
    let finished = app.state::<Recorders>().lock().stop();
    finished
}

/// The page `window` showed is gone: a new one started loading, or the window
/// was destroyed. Its meters close, and a meter that page asked for and that
/// has not yet opened is refused. A recording is the host's, and goes on.
fn page_ended<R: Runtime>(app: &AppHandle<R>, window: &str) {
    if let Some(recorders) = app.try_state::<Recorders>() {
        recorders.lock().page_ended(window);
    }
}

#[cfg(test)]
mod tests;
