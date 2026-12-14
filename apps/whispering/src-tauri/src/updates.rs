//! A check reports a version. Only a second click naming that version can install it.
use crate::microphone::{Engine, Microphone};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::UpdaterExt;

#[tauri::command]
#[specta::specta]
pub async fn update<R: Runtime>(
    app: AppHandle<R>,
    install: Option<String>,
) -> Result<Option<String>, String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = LOCK
        .try_lock()
        .map_err(|_| "An update is already in progress.")?;
    let updater = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    let Some(mut update) = found else {
        return Ok(None);
    };
    let prefix = format!(
        "https://github.com/EpicenterHQ/epicenter/releases/download/whispering-v{0}/Whispering_{0}_",
        update.version
    );
    if !update.download_url.as_str().starts_with(&prefix) {
        return Err("Unexpected Whispering download location.".into());
    }
    let Some(expected) = install else {
        return Ok(Some(update.version));
    };
    if expected != update.version {
        return Err("The available version changed. Check again.".into());
    }
    if cfg!(debug_assertions) {
        return Err("Install updates from a release build.".into());
    }
    update.timeout = Some(std::time::Duration::from_secs(600));
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    // Windows closes the process when it launches the installer. Check again
    // after downloading, since the global shortcut works during the download.
    if !matches!(app.state::<Engine>().read(), Microphone::Idle { .. })
        || unfinished(&crate::files::working_dir(&app)?).map_err(|e| e.to_string())?
    {
        return Err("Finish recording and transcribing before installing.".into());
    }
    update.install(bytes).map_err(|e| e.to_string())?;
    Ok(Some(update.version))
}

fn unfinished(dir: &std::path::Path) -> std::io::Result<bool> {
    let files = match dir.read_dir() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        result => result?,
    };
    for file in files {
        if file?.path().extension().is_some_and(|ext| ext == "webm") {
            return Ok(true);
        }
    }
    Ok(false)
}

#[test]
fn only_unfinished_recordings_block_an_install() {
    let dir = tempfile::tempdir().unwrap();
    let work = dir.path().join("working");
    assert!(!unfinished(&work).unwrap());
    std::fs::create_dir(&work).unwrap();
    std::fs::write(work.join(".DS_Store"), []).unwrap();
    assert!(!unfinished(&work).unwrap());
    std::fs::write(work.join("dictation.webm"), []).unwrap();
    assert!(unfinished(&work).unwrap());
}
