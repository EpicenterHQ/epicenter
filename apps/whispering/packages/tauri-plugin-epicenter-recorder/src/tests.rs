//! The plugin through Tauri's real invoke path, on the mock runtime, and
//! the host's own `record` and `finish`.
//!
//! No test opens a microphone: every refusal checked here happens before the
//! device is resolved, and the lifecycle of a held recording is driven with
//! the recorder's own stand-in worker.
//!
//! Key behaviors:
//! - The generated TypeScript bindings match the registered commands.
//! - `inputs` lists without opening anything; a meter or a recording asks for
//!   a microphone by that id, and an id that is not connected is refused.
//! - A meter is closed only by its window, and with its page, and counts as
//!   an open microphone while it is open.
//! - Without microphone access no meter or recording resolves a device;
//!   listing asks for nothing.
//! - Permission granted after page departure opens no meter for that page.
//! - `record` records only an id that is one plain name, whose audio does
//!   not exist yet, never through a link, at its audio's path.
//! - The host's recording is no window's: no page ending finishes it, and
//!   `finish` answers once the take is finished at its path.
//! - A window without the plugin's permission cannot call it.

use std::path::PathBuf;
use std::sync::Arc;

use serde_json::{json, Value};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::utils::acl::ExecutionContext;
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};

use crate::{init, Builder, Recorders, COMMANDS};

const BINDINGS: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../recorder/src/native/bindings.gen.ts"
);

/// Set `RECORDER_WRITE_BINDINGS=1` to rewrite the committed bindings.
#[test]
fn the_committed_typescript_bindings_match_the_registered_commands() {
    let generated =
        std::env::temp_dir().join(format!("recorder-bindings-{}.ts", std::process::id()));
    crate::specta_builder::<tauri::Wry>()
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
    if std::env::var_os("RECORDER_WRITE_BINDINGS").is_some() {
        std::fs::write(BINDINGS, &fresh).unwrap();
    }
    let committed = std::fs::read_to_string(BINDINGS).unwrap_or_default();
    assert!(
        committed == fresh,
        "apps/whispering/packages/recorder/src/native/bindings.gen.ts is stale; run `RECORDER_WRITE_BINDINGS=1 cargo test bindings` in apps/whispering/packages/tauri-plugin-epicenter-recorder"
    );
    for command in COMMANDS {
        assert!(
            fresh.contains(&format!("'plugin:epicenter-recorder|{command}'"))
                || fresh.contains(&format!("\"plugin:epicenter-recorder|{command}\"")),
            "{command} is listed for permissions but not registered"
        );
    }
}

struct Fixture {
    app: App<MockRuntime>,
    /// The host's folder.
    root: PathBuf,
    /// Where the recorder records its takes: `recordings/` in the folder.
    takes: PathBuf,
    _directory: tempfile::TempDir,
}

/// The mock context, allowing every command of the recorder.
fn context() -> tauri::Context<MockRuntime> {
    let mut context = mock_context(noop_assets());
    for command in COMMANDS {
        context.runtime_authority_mut().__allow_command(
            format!("plugin:epicenter-recorder|{command}"),
            ExecutionContext::Local,
        );
    }
    context
}

/// An app with the recorder, and a folder `notes` for the host to record in.
fn fixture() -> Fixture {
    fixture_with_access(|| Ok(()))
}

/// The fixture, with microphone access answered by `access`.
fn fixture_with_access(access: fn() -> crate::recorder::Result<()>) -> Fixture {
    let directory = tempfile::tempdir().unwrap();
    let real = std::fs::canonicalize(directory.path()).unwrap();
    let root = real.join("notes");
    let takes = root.join("recordings");
    let app = mock_builder()
        .plugin(Builder::new().access(access).build())
        .build(context())
        .expect("mock app");
    std::fs::create_dir_all(&root).unwrap();
    Fixture {
        app,
        root,
        takes,
        _directory: directory,
    }
}

fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    app.get_webview_window(label).unwrap_or_else(|| {
        WebviewWindowBuilder::new(app, label, Default::default())
            .build()
            .expect("mock window")
    })
}

fn call(
    window: &WebviewWindow<MockRuntime>,
    plugin: &str,
    command: &str,
    args: Value,
) -> Result<Value, Value> {
    tauri::test::get_ipc_response(
        window,
        InvokeRequest {
            cmd: format!("plugin:{plugin}|{command}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|body| body.deserialize::<Value>().expect("a JSON response"))
}

fn invoke(window: &WebviewWindow<MockRuntime>, command: &str, args: Value) -> Result<Value, Value> {
    call(window, "epicenter-recorder", command, args)
}

/// `record` the take `id` in the fixture's folder for the host, from the
/// microphone `device`, with nothing hearing its signals.
fn record(fixture: &Fixture, id: &str, device: Option<&str>) -> crate::RecorderError {
    crate::record(
        fixture.app.handle(),
        &fixture.root,
        id,
        device,
        Arc::new(|_| {}),
    )
    .expect_err("no test opens a microphone")
}

/// Whether the fixture's recorder holds a recording that is still capturing.
fn recording(fixture: &Fixture) -> bool {
    fixture.app.state::<Recorders>().lock().is_recording()
}

fn name(refusal: &Value) -> &str {
    refusal["name"].as_str().unwrap_or_default()
}

#[test]
fn inputs_answers_each_microphone_with_an_id_and_at_most_one_default() {
    let fixture = fixture();
    let main = window(&fixture.app, "main");
    let listed = invoke(&main, "inputs", json!({})).unwrap();
    let inputs = listed.as_array().expect("a list");
    for input in inputs {
        assert!(
            input["id"].as_str().is_some_and(|id| !id.is_empty()),
            "{input}"
        );
        assert!(input["name"].is_string(), "{input}");
    }
    let defaults = inputs
        .iter()
        .filter(|input| input["isDefault"] == json!(true))
        .count();
    assert!(defaults <= 1, "{listed}");
}

#[test]
fn a_microphone_that_is_not_connected_is_refused_not_replaced() {
    let fixture = fixture();
    let main = window(&fixture.app, "main");
    for device in ["coreaudio:no-such-device", "not an id"] {
        let refused = invoke(
            &main,
            "open_meter",
            json!({ "device": device, "levels": "__CHANNEL__:1" }),
        )
        .unwrap_err();
        assert_eq!(name(&refused), "InputUnavailable", "{device}: {refused}");
        let refused = record(&fixture, "a", Some(device));
        assert!(
            matches!(refused, crate::RecorderError::InputUnavailable { .. }),
            "{device}: {refused}"
        );
    }
    assert_eq!(fixture.app.state::<Recorders>().lock().open_meters(), 0);
    assert!(takes_in(&fixture.takes).is_empty());
}

#[test]
fn a_meter_is_closed_by_its_window_or_with_its_page() {
    let fixture = fixture();
    let main = window(&fixture.app, "main");
    let other = window(&fixture.app, "other");
    let recorders = fixture.app.state::<Recorders>();
    let refused = invoke(&main, "close_meter", json!({ "id": "1" })).unwrap_err();
    assert_eq!(name(&refused), "NotRecording", "{refused}");

    let page = recorders.lock().page("main");
    let first = "m1";
    recorders
        .lock()
        .add_meter(first, page, "main", crate::meter::Meter::stand_in())
        .unwrap();
    assert!(
        recorders.lock().is_capturing(),
        "an open meter is an open microphone"
    );
    assert!(
        !recorders.lock().is_recording(),
        "an open meter is not a recording"
    );
    let refused = invoke(&other, "close_meter", json!({ "id": first })).unwrap_err();
    assert_eq!(name(&refused), "NotRecording", "{refused}");
    assert_eq!(
        invoke(&main, "close_meter", json!({ "id": first })).unwrap(),
        Value::Null
    );
    assert_eq!(recorders.lock().open_meters(), 0);
    assert!(!recorders.lock().is_capturing());

    recorders
        .lock()
        .add_meter("m2", page, "main", crate::meter::Meter::stand_in())
        .unwrap();
    crate::page_ended(fixture.app.handle(), "other");
    assert_eq!(recorders.lock().open_meters(), 1);
    crate::page_ended(fixture.app.handle(), "main");
    assert_eq!(recorders.lock().open_meters(), 0);

    // A meter that finished opening after its page left is closed, not kept.
    let refused = recorders
        .lock()
        .add_meter("m3", page, "main", crate::meter::Meter::stand_in())
        .unwrap_err();
    assert!(
        matches!(refused, crate::RecorderError::NotRecording { .. }),
        "{refused:?}"
    );
    // So is one whose microphone stopped before it could be kept.
    let page = recorders.lock().page("main");
    let refused = recorders
        .lock()
        .add_meter("m4", page, "main", crate::meter::Meter::stand_in_gone())
        .unwrap_err();
    assert!(
        matches!(refused, crate::RecorderError::Failed { .. }),
        "{refused:?}"
    );
    assert_eq!(recorders.lock().open_meters(), 0);
    assert!(!recorders.lock().is_capturing());
}

#[test]
fn a_meter_that_stopped_on_its_own_is_dropped_and_no_longer_counts_as_open() {
    let fixture = fixture();
    let recorders = fixture.app.state::<Recorders>();
    let page = recorders.lock().page("main");
    recorders
        .lock()
        .add_meter("m1", page, "main", crate::meter::Meter::stand_in())
        .unwrap();
    assert!(recorders.lock().remove_meter("m1"));
    assert!(!recorders.lock().remove_meter("m1"));
    assert!(!recorders.lock().is_capturing());
}

#[test]
fn without_microphone_access_no_meter_or_recording_resolves_a_device() {
    let fixture = fixture_with_access(|| {
        Err(crate::RecorderError::PermissionDenied {
            message: "denied".to_string(),
        })
    });
    let main = window(&fixture.app, "main");
    // An id that is not connected would be `InputUnavailable` if the device
    // were resolved; the denial comes first.
    let refused = invoke(
        &main,
        "open_meter",
        json!({ "device": "not an id", "levels": "__CHANNEL__:1" }),
    )
    .unwrap_err();
    assert_eq!(name(&refused), "PermissionDenied", "{refused}");
    let refused = record(&fixture, "a", Some("not an id"));
    assert!(matches!(
        refused,
        crate::RecorderError::PermissionDenied { .. }
    ));
    assert!(takes_in(&fixture.takes).is_empty());
    // Listing asks for nothing.
    assert!(invoke(&main, "inputs", json!({})).is_ok());
}

#[test]
fn permission_granted_after_page_departure_opens_no_meter() {
    use std::sync::{mpsc, Mutex};
    use std::time::Duration;

    // The existing permission seam is a function pointer. Keep this gate local
    // to this test, and take it before waiting so departure holds no test lock.
    static PERMISSION: Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>> = Mutex::new(None);

    let (asking, asked) = mpsc::channel();
    let (grant, granted) = mpsc::channel();
    *PERMISSION.lock().unwrap() = Some((asking, granted));
    let fixture = fixture_with_access(|| {
        let (asking, granted) = PERMISSION.lock().unwrap().take().unwrap();
        asking.send(()).unwrap();
        granted.recv_timeout(Duration::from_secs(5)).unwrap();
        Ok(())
    });
    let main = window(&fixture.app, "main");
    let args = json!({ "device": "not an id", "levels": "__CHANNEL__:1" });
    let calling = std::thread::spawn(move || invoke(&main, "open_meter", args));

    asked.recv_timeout(Duration::from_secs(5)).unwrap();
    crate::page_ended(fixture.app.handle(), "main");
    grant.send(()).unwrap();

    let refused = calling.join().unwrap().unwrap_err();
    // Resolving the deliberately invalid id would answer InputUnavailable.
    // Page ownership must be checked first, without attempting a microphone.
    assert_eq!(name(&refused), "NotRecording", "{refused}");
    assert!(!fixture.app.state::<Recorders>().lock().is_capturing());
}

#[test]
fn shutdown_closes_meters_and_refuses_a_meter_opened_before_shutdown() {
    let fixture = fixture();
    let recorders = fixture.app.state::<Recorders>();
    let mut recorder = recorders.lock();
    let page = recorder.page("main");
    recorder
        .add_meter("held", page, "main", crate::meter::Meter::stand_in())
        .unwrap();
    let arriving = crate::meter::Meter::stand_in();

    recorder.shutdown();
    recorder.shutdown();
    assert!(!recorder.is_capturing());
    let refused = recorder
        .add_meter("arriving", page, "main", arriving)
        .unwrap_err();
    assert!(matches!(refused, crate::RecorderError::NotRecording { .. }));
    assert_eq!(recorder.open_meters(), 0);
}

#[test]
fn permission_granted_after_exit_finalization_resolves_no_device() {
    use std::sync::{mpsc, Mutex};
    use std::time::Duration;

    static PERMISSION: Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>> = Mutex::new(None);
    for command in ["open_meter", "record"] {
        let (asking, asked) = mpsc::channel();
        let (grant, granted) = mpsc::channel();
        *PERMISSION.lock().unwrap() = Some((asking, granted));
        let fixture = fixture_with_access(|| {
            let (asking, granted) = PERMISSION.lock().unwrap().take().unwrap();
            asking.send(()).unwrap();
            granted.recv_timeout(Duration::from_secs(5)).unwrap();
            Ok(())
        });
        let main = window(&fixture.app, "main");
        let (app, root) = (fixture.app.handle().clone(), fixture.root.clone());
        // Resolving the deliberately invalid id would answer InputUnavailable.
        let calling = std::thread::spawn(move || match command {
            "open_meter" => {
                let args = json!({ "device": "not an id", "levels": "__CHANNEL__:1" });
                name(&invoke(&main, command, args).unwrap_err()).to_owned()
            }
            _ => match crate::record(&app, &root, "a", Some("not an id"), Arc::new(|_| {})) {
                Err(crate::RecorderError::NotRecording { .. }) => "NotRecording".to_owned(),
                other => format!("{other:?}"),
            },
        });

        asked.recv_timeout(Duration::from_secs(5)).unwrap();
        // The exact recorder operation dispatched by the plugin's RunEvent::Exit.
        fixture.app.state::<Recorders>().lock().shutdown();
        grant.send(()).unwrap();

        assert_eq!(
            calling.join().unwrap(),
            "NotRecording",
            "{command}: exit finalization must reject deferred capture before device resolution"
        );
        assert!(takes_in(&fixture.takes).is_empty());
    }
}

/// How many 16 kHz samples the audio file at `path` decodes to, through the
/// decoder transcription reads a recording with.
fn decoded_samples(path: &std::path::Path) -> usize {
    tauri_plugin_epicenter_transcription::audio::decode_to_pcm16k_mono(
        &std::fs::read(path).unwrap(),
    )
    .unwrap()
    .len()
}

/// The files in the takes directory.
fn takes_in(takes: &std::path::Path) -> Vec<String> {
    std::fs::read_dir(takes)
        .map(|entries| {
            entries
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default()
}

fn recorders(fixture: &Fixture) -> std::sync::MutexGuard<'_, crate::recorder::Recorder> {
    fixture.app.state::<Recorders>().inner().lock()
}

/// The host's recording outlives every page: a reload or a closed window
/// finishes nothing, and `finish` finishes it in place, answering once the
/// take is finished at its path.
#[test]
fn the_hosts_recording_is_no_windows_to_end_and_finish_finishes_it_in_place() {
    let fixture = fixture();
    let path = fixture.takes.join("a.webm");
    std::fs::create_dir_all(&fixture.takes).unwrap();
    let refused = crate::finish(fixture.app.handle()).unwrap_err();
    assert!(matches!(refused, crate::RecorderError::NotRecording { .. }));

    crate::recorder::tests::hold_recording(&mut recorders(&fixture), &path, "a", "7");
    assert!(path.exists(), "a recording is at its path while it records");
    crate::page_ended(fixture.app.handle(), "main");
    assert!(recording(&fixture), "a page ending leaves it recording");

    let finished = crate::finish(fixture.app.handle()).unwrap();
    assert_eq!((finished.id.as_str(), finished.duration_ms), ("a", 1000));
    assert_eq!(
        decoded_samples(&path),
        crate::recorder::RECORDING_RATE as usize
    );
    assert_eq!(takes_in(&fixture.takes), ["a.webm"], "nothing beside it");
    assert!(
        !recording(&fixture),
        "the recorder is free for the next record"
    );
}

/// `record` is refused before any microphone opens, and before the person
/// is asked for access: an id that is not one plain name, audio already
/// there, and `recordings/` being a link. It makes `recordings/` when
/// missing, and with access off it creates nothing in it.
#[test]
fn the_host_is_refused_before_a_microphone_opens() {
    let fixture = fixture_with_access(|| {
        Err(crate::RecorderError::PermissionDenied {
            message: "denied".to_string(),
        })
    });
    for id in [
        "../outside",
        "/absolute",
        "recordings/a",
        "a.webm",
        ".a",
        "a b",
        "",
    ] {
        let refused = record(&fixture, id, None);
        assert!(
            matches!(refused, crate::RecorderError::Refused { .. }),
            "{id:?}: {refused}"
        );
    }
    assert!(!fixture.takes.exists());

    let refused = record(&fixture, "A-0_b", None);
    assert!(matches!(
        refused,
        crate::RecorderError::PermissionDenied { .. }
    ));
    assert_eq!(std::fs::read_dir(&fixture.takes).unwrap().count(), 0);

    std::fs::write(fixture.takes.join("a.webm"), b"kept").unwrap();
    let refused = record(&fixture, "a", None);
    assert!(matches!(refused, crate::RecorderError::Refused { .. }));
    assert_eq!(
        std::fs::read(fixture.takes.join("a.webm")).unwrap(),
        b"kept"
    );
    assert!(!recording(&fixture));
}

#[cfg(unix)]
#[test]
fn the_host_never_records_through_a_link() {
    let fixture = fixture();
    let outside = fixture.root.parent().unwrap().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, fixture.root.join("recordings")).unwrap();
    let refused = record(&fixture, "a", None);
    assert!(matches!(refused, crate::RecorderError::Refused { .. }));
    assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0);
}

#[test]
fn a_window_without_the_permission_cannot_call_the_plugin() {
    let app = mock_builder()
        .plugin(init())
        .build(mock_context(noop_assets()))
        .unwrap();
    let main = window(&app, "main");
    for command in COMMANDS {
        let refused = invoke(&main, command, json!({})).unwrap_err();
        let text = refused
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| refused.to_string());
        assert!(text.contains("not allowed"), "{command}: {refused}");
    }
}
