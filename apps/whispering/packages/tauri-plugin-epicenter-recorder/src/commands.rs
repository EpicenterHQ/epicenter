//! The IPC surface: list the microphones and read one's level. Recording
//! is the host's own (`crate::record`, `crate::finish`), and no command.
//!
//! A microphone is named by the id `inputs` answers, never by the name a
//! WebView gives it: on the desktop the page opens no microphone of its own.
//!
//! The host names its folder and a recording by its id, one plain name
//! with no extension (`new_recording`). Only then is the microphone opened. The
//! recording is written at `working/<id>.recording.webm` in the folder and
//! finished there; the host moves it on from there.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, Webview};

use crate::ended::{EndedReason, RecordingSignal};
use crate::error::RecorderError;
use crate::recorder::{Input, Result};
use crate::Recorders;

fn ensure_recordings_dir(dir: &Path) -> Result<()> {
    let metadata = match fs::symlink_metadata(dir) {
        Err(error) if error.kind() == ErrorKind::NotFound => match fs::create_dir(dir) {
            Ok(()) => return Ok(()),
            // Another process may have created a link here in the meantime.
            Err(error) if error.kind() == ErrorKind::AlreadyExists => fs::symlink_metadata(dir),
            Err(error) => Err(error),
        },
        result => result,
    };
    let dir = dir.display();
    let metadata = metadata.map_err(|error| RecorderError::failed(format!("{dir}: {error}")))?;

    if metadata.is_dir() {
        Ok(())
    } else if metadata.file_type().is_symlink() {
        Err(RecorderError::refused(format!("{dir} is a symbolic link")))
    } else {
        Err(RecorderError::failed(format!("{dir} is not a directory")))
    }
}

/// Prepare `working/<id>.recording.webm` in `folder`, the host's own.
pub(crate) fn new_recording(folder: &Path, id: &str) -> Result<PathBuf> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(RecorderError::refused(format!(
            "{id:?} is not a recording id: one or more of A-Z, a-z, 0-9, - and _"
        )));
    }
    let working = folder.join("working");
    ensure_recordings_dir(&working)?;
    let path = working.join(format!("{id}.recording.webm"));
    // Checked here as well as at creation, so an id whose audio is there is
    // refused before the microphone permission prompt.
    match fs::symlink_metadata(&path) {
        Ok(_) => Err(RecorderError::refused(format!(
            "a file is already at working/{id}.recording.webm"
        ))),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(path),
        Err(error) => Err(RecorderError::failed(format!(
            "{}: {error}",
            path.display()
        ))),
    }
}

/// The microphones connected now, each with the id to ask for it by. Opens
/// nothing.
#[tauri::command]
#[specta::specta]
pub async fn inputs() -> Result<Vec<Input>> {
    tauri::async_runtime::spawn_blocking(|| crate::recorder::list_inputs(&cpal::default_host()))
        .await
        .map_err(|error| RecorderError::failed(error.to_string()))?
}

/// Open the microphone whose id is `device`, or the system default when
/// none is named or that one is not connected, to send
/// its level on `levels` until `close_meter`, or until this window's page
/// reloads or the window is destroyed. Nothing is recorded. Microphone access
/// is asked for first, and a denial opens nothing. Returns the id to close.
#[tauri::command]
#[specta::specta]
pub async fn open_meter<R: Runtime>(
    webview: Webview<R>,
    device: Option<String>,
    levels: Channel<RecordingSignal>,
) -> Result<String> {
    let app = webview.app_handle().clone();
    let owner = webview.label().to_string();
    let recorders = webview.state::<Recorders>();
    let page = recorders.lock().page(&owner);
    let access = recorders.access;
    let opening_app = app.clone();
    let opening_owner = owner.clone();
    let id = crate::recorder::next_id();
    let gone_app = app.clone();
    let gone_id = id.clone();
    let on_gone = move || {
        if let Some(recorders) = gone_app.try_state::<Recorders>() {
            recorders.lock().remove_meter(&gone_id);
        }
    };
    let meter = tauri::async_runtime::spawn_blocking(move || {
        access()?;
        // Permission may outlive the page, so its ownership is checked
        // here, and again when the meter is kept (`add_meter`). The lock is
        // let go before the microphone opens: a device that does not
        // answer must hold up nothing else, and one a recording is still
        // waiting on is not asked a second time.
        {
            let recorders = opening_app.state::<Recorders>();
            let recorder = recorders.lock();
            recorder.require_running()?;
            if recorder.page(&opening_owner) != page {
                return Err(RecorderError::not_recording(
                    "the page that asked to open a meter has gone",
                ));
            }
            recorder.require_answering()?;
        }
        crate::meter::open(device.as_deref(), levels, on_gone)
    })
    .await
    .map_err(|error| RecorderError::failed(error.to_string()))??;
    recorders.lock().add_meter(&id, page, &owner, meter)?;
    Ok(id)
}

/// Close the meter `id` this window opened, releasing its microphone.
#[tauri::command]
#[specta::specta]
pub async fn close_meter<R: Runtime>(webview: Webview<R>, id: String) -> Result<()> {
    let closed = webview
        .state::<Recorders>()
        .lock()
        .close_meter(&id, webview.label());
    closed
}

/// End a recording's capture because its stream died, and tell the host why.
///
/// Not a command: the recorder calls this from a thread of its own when the
/// cpal error callback or a failed write ends capture. Nobody asked for this
/// ending, so unlike `finish` there is no call to return through,
/// which is the entire reason the signal exists at all.
///
/// # The captured audio survives, and the signal does not carry it
///
/// The microphone is released and the recording stays exactly where it was:
/// holding the one recorder slot, with its file intact. The host finalizes
/// it by calling `finish`.
pub(crate) fn end_recording_capture<R: Runtime>(app: &AppHandle<R>, id: &str, reason: EndedReason) {
    let Some(recorders) = app.try_state::<Recorders>() else {
        return;
    };
    // A no-op when the id is not the held recording or its capture already
    // ended: the stream error may have arrived after the host started
    // another recording, and cpal may report the same failure more than once.
    let Some(signals) = recorders.lock().end_capture(id, reason) else {
        return;
    };
    log::warn!("Recording {id} lost its capture ({reason:?})");
    signals(RecordingSignal::Ended { reason });
}
