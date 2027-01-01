//! Calls from outside the window: the `whispering` command (`cli.rs`)
//! reaches the microphone through a socket file here, and
//! Rust answers it. No window is asked, so a call works while the main
//! window is closed or loading.
//!
//! One connection is one call. The caller writes one line of JSON, the app
//! answers with one line, and the connection closes:
//!
//! ```txt
//! in    {"action":"stop"}
//! out   {"answer":{"data":{"recording":false,"id":null},"error":null}}
//! ```
//!
//! A disconnected dictate caller cancels its open microphone. Ordinary
//! presses run to completion even on disconnect. A caller sending no line within a
//! few seconds is closed unanswered.
//!
//! The socket is `run/a.sock` in the app's data directory, bound when the
//! app starts. Nothing removes it when the app quits: the next launch
//! replaces a file nothing answers at. Only this account can open the
//! `run` folder. Windows has no listener yet.

use std::path::PathBuf;

use serde_json::{json, Value};

use crate::microphone::{Engine, Press};
/// The longest request line read, in bytes. A longer one, or one that is
/// not UTF-8, closes the connection unanswered.
#[cfg(unix)]
const REQUEST_LIMIT: u64 = 1 << 20;

/// How long a caller has to send its line. One that connects and says
/// nothing is closed unanswered. A test does not wait five seconds for it.
#[cfg(unix)]
const REQUEST_WAIT: std::time::Duration =
    std::time::Duration::from_millis(if cfg!(test) { 200 } else { 5000 });

/// The app and command share this path so they always use the same socket.
/// A path the system finds too long fails where it is bound or connected to.
#[cfg(unix)]
pub fn socket_path(identifier: &str) -> Result<PathBuf, String> {
    let dir = data_dir(identifier)
        .ok_or_else(|| "Whispering could not find its app data directory".to_string())?;
    Ok(dir.join("run").join("a.sock"))
}

/// The app data directory follows Tauri's layout without a Tauri handle.
#[cfg(unix)]
fn data_dir(identifier: &str) -> Option<PathBuf> {
    let home = || std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = home().map(|home| home.join("Library/Application Support"));
    #[cfg(not(target_os = "macos"))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".local/share")));
    base.map(|base| base.join(identifier))
}

/// The actions that press the microphone, by the name a caller gives.
const PRESSES: [(&str, Press); 4] = [
    ("start", Press::Start),
    ("stop", Press::Stop),
    ("toggle", Press::Toggle),
    ("cancel", Press::Cancel),
];

/// The error of a call that never began: the command exits 2 on its name.
fn not_started(message: String) -> Value {
    json!({ "name": "NotStarted", "message": message })
}

fn answer_call(answered: Result<Value, Value>) -> String {
    let (data, error) = match answered {
        Ok(data) => (data, Value::Null),
        Err(error) => (Value::Null, error),
    };
    json!({ "answer": { "data": data, "error": error } }).to_string()
}

#[cfg(unix)]
async fn run(
    engine: &Engine,
    line: &str,
    stream: &mut (impl tokio::io::AsyncRead + Unpin),
) -> Result<Value, Value> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Call {
        action: String,
    }

    // Serde can also read a struct from a positional array. Only objects are calls.
    let Some(Call { action }) = line
        .trim_start()
        .starts_with('{')
        .then(|| serde_json::from_str::<Call>(line).ok())
        .flatten()
    else {
        return Err(not_started(
            r#"A call is one line of JSON like {"action":"toggle"}"#.to_string(),
        ));
    };
    if action == "dictate" {
        use tokio::io::AsyncReadExt;
        // Keep the connection open in both directions until the answer.
        let mut byte = [0u8; 1];
        let result = tokio::select! {
            answer = dictate(engine) => Some(answer),
            _ = stream.read(&mut byte) => None,
        };
        // The receiver has dropped before the microphone checks for cancellation.
        return result.unwrap_or_else(|| {
            engine.caller_left();
            Err(not_started("Dictation caller left.".into()))
        });
    }
    if let Some((_, press)) = PRESSES.iter().find(|(name, _)| *name == action) {
        let pressed = engine.command(*press).await;
        return pressed
            .map(|pressed| json!(pressed))
            .map_err(|failure| json!(failure));
    }
    let names = PRESSES.map(|(name, _)| name).join(", ");
    Err(not_started(format!(
        "Whispering has no action {action:?}. Choose from {names}, dictate."
    )))
}

#[cfg(unix)]
async fn dictate(engine: &Engine) -> Result<Value, Value> {
    let (reply, text) = tokio::sync::oneshot::channel();
    let started = engine
        .dictate(reply)
        .await
        .map_err(|failure| json!(failure))?;
    if !started.recording {
        return Err(not_started("The microphone is busy.".into()));
    }
    text.await
        .unwrap_or_else(|_| Err("Dictation ended without a transcript.".into()))
        .and_then(crate::worker::Review::for_script)
        .map(Value::String)
        .map_err(|message| json!({"name": "NoTranscript", "message": message}))
}

/// Take calls for the microphone on the app's socket for as long as the app runs.
/// An error is why the `whispering` command cannot reach this app.
pub fn open(identifier: &str, engine: Engine) -> Result<(), String> {
    #[cfg(unix)]
    listen(socket_path(identifier)?, engine)?;
    #[cfg(not(unix))]
    let _ = (identifier, engine);
    Ok(())
}

/// Bind the socket at `path`, in a folder only this account can open, and
/// answer each call with `engine`.
#[cfg(unix)]
fn listen(path: PathBuf, engine: Engine) -> Result<(), String> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};

    let folder = path.parent().unwrap_or(&path);
    let private = std::fs::Permissions::from_mode(0o700);
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(folder)
        // A folder already there keeps its old mode until this.
        .and_then(|()| std::fs::set_permissions(folder, private))
        .map_err(|error| format!("{} could not be made: {error}", folder.display()))?;
    // A socket that answers is another Whispering's, which the
    // single-instance plugin did not stop (a development build beside the
    // installed app, say): it keeps the command.
    if std::os::unix::net::UnixStream::connect(&path).is_ok() {
        return Err(format!(
            "another Whispering is answering at {}",
            path.display()
        ));
    }
    // A file left by a Whispering that has quit.
    let _ = std::fs::remove_file(&path);
    let listener = {
        // Inside the runtime, so tokio can register the socket here.
        let runtime = tauri::async_runtime::handle();
        let _entered = runtime.inner().enter();
        tokio::net::UnixListener::bind(&path)
    }
    .map_err(|error| format!("{} could not be opened: {error}", path.display()))?;
    tauri::async_runtime::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    tauri::async_runtime::spawn(serve(stream, engine.clone()));
                }
                // Out of file descriptors, say: wait for some to close
                // rather than spin on the same failure.
                Err(_) => tokio::time::sleep(std::time::Duration::from_millis(100)).await,
            }
        }
    });
    Ok(())
}

/// One call: read the caller's line, and write the line that answers it.
/// A dictate connection also owns the lifetime of its microphone.
#[cfg(unix)]
async fn serve(stream: tokio::net::UnixStream, engine: Engine) {
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

    let mut stream = BufReader::new(stream);
    let mut line = String::new();
    let mut limited = (&mut stream).take(REQUEST_LIMIT + 1);
    let whole = tokio::time::timeout(REQUEST_WAIT, limited.read_line(&mut line)).await;
    // Timed out: the caller sent no line. An error: the line is not UTF-8.
    // No newline: the caller left, or the line is over the limit.
    if !matches!(whole, Ok(Ok(_))) || line.pop() != Some('\n') {
        return;
    }
    let answer = answer_call(run(&engine, &line, &mut stream).await);
    let _ = stream.write_all(format!("{answer}\n").as_bytes()).await;
    let _ = stream.shutdown().await;
}

#[cfg(all(test, unix))]
mod tests {
    use std::io::{BufRead, Read, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixStream as Caller;
    use std::sync::Arc;
    use std::time::Duration;

    use tauri_plugin_epicenter_recorder::RecorderError;

    use super::*;
    use crate::microphone::tests::{eventually, world, World, IDLE};
    use crate::microphone::Microphone;
    use crate::recordings::{self, Recording};
    use crate::worker::Delivered;

    const SOON: Duration = Duration::from_secs(5);
    /// What the worker's stand-in hears in a recording it was told nothing of.
    const SAID: &str = "remind me to send the invoice b4 friday";

    /// The app as a caller finds it: a microphone with no hardware over a
    /// real folder, its socket in a folder of its own, and no window.
    struct App {
        world: World,
        path: PathBuf,
    }

    fn app() -> App {
        let world = world();
        let path = world.dir.path().join("run").join("a.sock");
        let app = App { world, path };
        listen(app.path.clone(), app.world.engine.clone()).unwrap();
        app
    }

    impl App {
        /// Start the worker on what the microphone hands over, as the app
        /// does, and answer its hands: no server, clipboard or keyboard.
        fn working(&mut self) -> Arc<crate::worker::tests::Fake> {
            let hands = Arc::new(crate::worker::tests::Fake::default());
            let (_, idle) = tokio::sync::mpsc::unbounded_channel();
            let queue = std::mem::replace(&mut self.world.handed, idle);
            let folder = self.world.folder.clone();
            tauri::async_runtime::spawn(crate::worker::run(folder, hands.clone(), queue));
            hands
        }

        /// The note of `id` and its text, once it is written (its audio may
        /// still be moving in beside it).
        fn note(&self, id: &str) -> Option<(Recording, String)> {
            let recordings = self.world.dir.path().join(crate::files::RECORDINGS);
            let mut notes = recordings::read(&recordings, &[id.to_string()]).unwrap();
            notes.pop().map(|note| (note.recording, note.text))
        }

        /// Connect and send `line`, as the command does.
        fn calling(&self, line: &str) -> Caller {
            let mut caller = Caller::connect(&self.path).unwrap();
            caller.set_read_timeout(Some(SOON)).unwrap();
            caller.write_all(line.as_bytes()).unwrap();
            caller
        }

        /// Call `action`, and give the `answer` that comes back.
        fn call(&self, action: &str) -> Value {
            answer(self.calling(&format!("{{\"action\":\"{action}\"}}\n")))
        }
    }

    /// Everything the app wrote before it closed the connection.
    fn rest(caller: Caller) -> String {
        let mut text = String::new();
        std::io::BufReader::new(caller)
            .read_to_string(&mut text)
            .unwrap();
        text
    }

    /// The one line the app answered, as its `answer`.
    fn answer(caller: Caller) -> Value {
        let text = rest(caller);
        assert!(
            text.ends_with('\n') && text.matches('\n').count() == 1,
            "{text:?}"
        );
        serde_json::from_str::<Value>(&text).unwrap()["answer"].take()
    }

    fn data(recording: bool, id: &Value) -> Value {
        json!({ "data": { "recording": recording, "id": id }, "error": null })
    }

    #[test]
    fn dictate_returns_its_own_final_text_without_clipboard_delivery() {
        let mut app = app();
        let hands = app.working();
        std::fs::write(
            app.world.dir.path().join("dictionary.txt"),
            "b4 -> before\n",
        )
        .unwrap();
        let caller = app.calling("{\"action\":\"dictate\"}\n");
        let Microphone::Listening { id, .. } = app
            .world
            .until(|state| matches!(state, Microphone::Listening { .. }))
        else {
            unreachable!()
        };
        assert_eq!(app.call("dictate")["error"]["name"], "NotStarted");
        assert_eq!(app.call("stop"), data(false, &json!(id)));
        let response = answer(caller);
        let expected = "remind me to send the invoice before friday";
        assert_eq!(response, json!({"data":expected,"error":null}));
        assert_eq!(hands.steps(), [format!("transcribe {id}")]);
        let (note, text) = app.note(&id).unwrap();
        assert_eq!(text, expected);
        assert!(matches!(note,Recording::Transcribed { original: Some(raw), .. } if raw == SAID));
    }

    #[test]
    fn stop_before_the_end_signal_keeps_partial_text_out_of_the_pipe() {
        let mut app = app();
        let hands = app.working();
        let caller = app.calling("{\"action\":\"dictate\"}\n");
        app.world
            .until(|state| matches!(state, Microphone::Listening { .. }));
        *app.world.hands.ended_on_stop.lock().unwrap() =
            Some(tauri_plugin_epicenter_recorder::EndedReason::DeviceDisconnected);
        let stopped = app.call("stop");
        let id = stopped["data"]["id"].as_str().unwrap();
        let result = answer(caller);
        assert!(result["data"].is_null());
        assert_eq!(result["error"]["name"], "NoTranscript");
        assert_eq!(app.note(id).unwrap().1, SAID);
        assert_eq!(hands.steps(), [format!("transcribe {id}")]);
    }

    #[test]
    fn dictate_cancel_and_silence_have_no_output() {
        let mut app = app();
        let hands = app.working();
        let caller = app.calling("{\"action\":\"dictate\"}\n");
        app.world
            .until(|state| matches!(state, Microphone::Listening { .. }));
        app.call("cancel");
        let cancelled = answer(caller);
        assert!(cancelled["data"].is_null() && cancelled["error"].is_object());
        assert!(app.world.files().is_empty());

        let caller = app.calling("{\"action\":\"dictate\"}\n");
        let Microphone::Listening { id, .. } = app
            .world
            .until(|state| matches!(state, Microphone::Listening { .. }))
        else {
            unreachable!()
        };
        hands.hear(&id, || Ok(String::new()));
        app.call("stop");
        let silent = answer(caller);
        assert!(silent["data"].is_null());
        assert_eq!(silent["error"]["message"], "No speech detected.");
        assert_eq!(hands.steps(), [format!("transcribe {id}")]);
    }

    #[test]
    fn a_disconnected_dictate_caller_cancels_only_its_own_microphone() {
        let app = app();
        let caller = app.calling("{\"action\":\"dictate\"}\n");
        app.world
            .until(|state| matches!(state, Microphone::Listening { .. }));
        drop(caller);
        app.world.until(|state| *state == IDLE);
        assert!(app.world.files().is_empty());
        let next = app.call("start")["data"]["id"].clone();
        assert_eq!(app.call("dictate")["error"]["name"], "NotStarted");
        app.world.engine.caller_left();
        assert_eq!(app.call("stop"), data(false, &next));
    }

    #[test]
    fn a_command_cannot_claim_to_stop_a_microphone_still_opening() {
        let app = app();
        let open = app.world.hands.opening.shut();
        let caller = app.calling("{\"action\":\"dictate\"}\n");
        app.world.until(|s| *s == Microphone::Opening);
        for (command, _) in PRESSES {
            assert_eq!(app.call(command)["error"]["name"], "NotStarted");
        }
        drop(open);
        app.world
            .until(|s| matches!(s, Microphone::Listening { .. }));
        assert_eq!(app.call("cancel"), data(false, &Value::Null));
        assert!(answer(caller)["data"].is_null());
    }

    #[test]
    fn disconnect_while_opening_leaves_no_live_recording() {
        let app = app();
        let open = app.world.hands.opening.shut();
        let caller = app.calling("{\"action\":\"dictate\"}\n");
        // Wait until the fake device holds the recording, before it answers open.
        eventually(|| {
            app.world
                .files()
                .iter()
                .any(|f| f.ends_with(".webm"))
        });
        drop(caller);
        app.world
            .until(|state| matches!(state, Microphone::Idle { .. }));
        drop(open);
        eventually(|| app.world.hands.log().iter().any(|entry| entry == "close"));
        eventually(|| app.world.files().is_empty());
    }

    #[test]
    fn two_waiting_commands_cannot_swap_transcripts() {
        let mut app = app();
        let hands = app.working();
        let record = || {
            let caller = app.calling("{\"action\":\"dictate\"}\n");
            let Microphone::Listening { id, .. } = app
                .world
                .until(|state| matches!(state, Microphone::Listening { .. }))
            else {
                unreachable!()
            };
            (caller, id)
        };
        let (release, held) = std::sync::mpsc::channel::<()>();
        let held = std::sync::Mutex::new(held);
        let (first, id) = record();
        hands.hear(&id, move || {
            let _ = held.lock().unwrap().recv_timeout(SOON);
            Ok("first".into())
        });
        app.call("stop");
        eventually(|| hands.steps() == [format!("transcribe {id}")]);
        let (second, next) = record();
        hands.hear(&next, || Ok("second".into()));
        app.call("stop");
        drop(release);
        assert_eq!(answer(second)["data"], "second");
        assert_eq!(answer(first)["data"], "first");
        assert_eq!(
            hands.steps(),
            [format!("transcribe {id}"), format!("transcribe {next}")]
        );
    }

    /// Every press from idle, and again while it records: whether it
    /// records now, and the id of the recording the call started or kept.
    #[test]
    fn each_press_answers_whether_it_records_and_the_recording_s_id() {
        for (action, press) in PRESSES {
            let app = app();
            let starts = matches!(press, Press::Start | Press::Toggle);
            let idle = app.call(action);
            let mut id = idle["data"]["id"].clone();
            assert_eq!(idle, data(starts, &id), "{action} when idle");
            assert_eq!(id.is_string(), starts, "{action} when idle");
            if !starts {
                id = app.call("start")["data"]["id"].clone();
            }

            let expected = match press {
                Press::Start => data(true, &id),
                Press::Cancel => data(false, &Value::Null),
                Press::Stop | Press::Toggle => data(false, &id),
            };
            assert_eq!(app.call(action), expected, "{action} while it records");
            assert!(app.world.failures().is_empty());
            // Handed over before the call is answered, as for any press.
            let id = id.as_str().unwrap();
            let left = match press {
                Press::Start => vec![format!("recordings/{id}.webm")],
                Press::Cancel => Vec::new(),
                Press::Stop | Press::Toggle => vec![format!("recordings/{id}.webm")],
            };
            assert_eq!(app.world.files(), left, "{action}");
        }
    }

    #[test]
    fn a_microphone_that_will_not_open_is_the_call_s_error_and_leaves_it_idle() {
        let app = app();
        *app.world.hands.refuses.lock().unwrap() = Some(RecorderError::NoInputDevice {
            message: "No microphone was found".to_string(),
        });
        let failure = json!({
            "name": "NoMicrophone",
            "message": "No microphone was found",
            "ended": null
        });
        assert_eq!(
            app.call("toggle"),
            json!({ "data": null, "error": failure })
        );
        // The windows read it on the microphone, idle again.
        assert_eq!(
            json!(app.world.engine.read()),
            json!({ "kind": "idle", "failure": failure })
        );
    }

    /// A whole recording, from the command's press to the text in the app in
    /// front, through the socket, the microphone, the worker and the
    /// folder as the app runs them. Only the hardware and the network,
    /// clipboard and keyboard are stood in for.
    #[test]
    fn a_recording_goes_from_the_press_to_the_paste() {
        let mut app = app();
        let hands = app.working();
        app.world
            .hands
            .settings
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .output_paste = true;
        *hands.delivers.lock().unwrap() = Some(Ok(Delivered::Pasted));

        let id = app.call("toggle")["data"]["id"].clone();
        assert_eq!(app.call("toggle"), data(false, &id));

        let id = id.as_str().unwrap().to_string();
        let pasted = Recording::Pasted {
            duration_ms: 4200,
            original: None,
            problem: None,
            reason: None,
        };
        eventually(|| app.note(&id) == Some((pasted.clone(), SAID.to_string())));
        assert_eq!(
            hands.steps(),
            [
                format!("transcribe {id}"),
                format!("deliver {SAID}, may paste")
            ]
        );
    }

    #[test]
    fn a_recording_made_while_the_one_before_is_transcribed_waits_its_turn_and_both_finish() {
        let mut app = app();
        let hands = app.working();
        // The first recording's transcription waits until `release` is dropped.
        let (release, held) = std::sync::mpsc::channel::<()>();
        let held = std::sync::Mutex::new(held);
        let record = |text: &'static str| {
            let id = app.call("toggle")["data"]["id"].clone();
            let id = id.as_str().unwrap().to_string();
            (id, move || Ok(text.to_string()))
        };
        let stop = |id: &str| assert_eq!(app.call("toggle"), data(false, &json!(id)));
        let (first, long) = record("the long one");
        hands.hear(&first, move || {
            let _ = held.lock().unwrap().recv();
            long()
        });
        stop(&first);
        eventually(|| hands.steps() == [format!("transcribe {first}")]);
        let (second, short) = record("the short one");
        hands.hear(&second, short);
        stop(&second);
        // The second is recorded and handed over, and the first is not out
        // yet. (Made in one millisecond here, the two ids sort either way.)
        let mut handed = [first.clone(), second.clone()].map(|id| format!("recordings/{id}.webm"));
        handed.sort();
        assert_eq!(app.world.files(), handed);
        assert_eq!(hands.steps(), [format!("transcribe {first}")]);
        drop(release);

        let copied = Recording::Copied {
            duration_ms: 4200,
            original: None,
            problem: None,
            reason: None,
        };
        eventually(|| {
            app.note(&first) == Some((copied.clone(), "the long one".to_string()))
                && app.note(&second) == Some((copied.clone(), "the short one".to_string()))
        });
    }

    #[test]
    fn a_line_that_is_no_call_or_names_no_action_never_begins() {
        let app = app();
        for line in [
            "",
            "copy-latest",
            r#"{"action":"transcribe-file","input":{"path":"/tmp/a.webm"}}"#,
            r#"{"action":"start","input":{}}"#,
            "[]",
            r#"["start"]"#,
            r#"{"action":"stop","action":"start"}"#,
            r#"{"action":"transcribe-file"}"#,
            "null",
            "{\"input\":{}}",
            "{\"action\":3}",
        ] {
            let refused = answer(app.calling(&format!("{line}\n")));
            assert_eq!(refused["error"]["name"], "NotStarted", "{line}");
            assert_eq!(refused["data"], Value::Null);
        }
        let unknown = app.call("copy-latest");
        assert_eq!(unknown["error"]["name"], "NotStarted");
        let message = unknown["error"]["message"].as_str().unwrap();
        for (name, _) in PRESSES {
            assert!(message.contains(name), "{message}");
            let removed = app.call(&format!("{name}-recording"));
            assert_eq!(removed["error"]["name"], "NotStarted");
        }
        assert!(message.contains("dictate"));
        assert_eq!(app.world.engine.read(), IDLE);
    }

    #[test]
    fn help_lists_the_five_commands_the_socket_accepts() {
        let names = crate::cli::HELP
            .lines()
            .filter_map(|line| line.strip_prefix("  ")?.split_whitespace().next())
            .filter(|name| !name.starts_with('-'))
            .collect::<Vec<_>>();
        assert_eq!(names, ["start", "stop", "toggle", "cancel", "dictate"]);
        for (name, _) in PRESSES {
            assert!(names.contains(&name));
        }
    }

    #[test]
    fn the_folder_is_this_persons_alone() {
        let app = app();
        let mode = std::fs::metadata(app.path.parent().unwrap())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o700);
    }

    #[test]
    fn binding_replaces_a_socket_file_nothing_answers_at() {
        let app = app();
        // A Whispering that has quit left its file.
        let stale = app.world.dir.path().join("stale").join("a.sock");
        std::fs::create_dir(stale.parent().unwrap()).unwrap();
        drop(std::os::unix::net::UnixListener::bind(&stale).unwrap());
        assert!(stale.exists());
        listen(stale.clone(), app.world.engine.clone()).unwrap();
        let mut caller = Caller::connect(&stale).unwrap();
        caller.set_read_timeout(Some(SOON)).unwrap();
        caller.write_all(b"{\"action\":\"stop\"}\n").unwrap();
        assert_eq!(answer(caller), data(false, &Value::Null));
    }

    /// A second Whispering (a development build beside the installed app)
    /// must not take the command from the one that has it.
    #[test]
    fn a_socket_that_answers_is_left_to_the_app_that_has_it() {
        let app = app();
        let second = listen(app.path.clone(), app.world.engine.clone());
        assert!(second.is_err_and(|why| why.contains("another Whispering")));
        assert!(app.path.exists());
        assert_eq!(app.call("stop"), data(false, &Value::Null));
    }

    #[test]
    fn a_caller_that_connects_and_sends_nothing_is_closed_unanswered() {
        let app = app();
        let silent = Caller::connect(&app.path).unwrap();
        silent.set_read_timeout(Some(SOON)).unwrap();
        let half = app.calling("{\"action\":");
        let started = std::time::Instant::now();
        assert_eq!(rest(silent), "");
        assert_eq!(rest(half), "");
        assert!(started.elapsed() < SOON, "closed by the app, not this test");
        assert!(started.elapsed() >= REQUEST_WAIT / 2);
    }

    #[test]
    fn a_caller_that_closes_its_writing_side_is_still_answered() {
        let app = app();
        let caller = app.calling("{\"action\":\"stop\"}\n");
        caller.shutdown(std::net::Shutdown::Write).unwrap();
        assert_eq!(answer(caller), data(false, &Value::Null));
    }

    #[test]
    fn a_caller_that_leaves_changes_nothing() {
        let app = app();
        let open = app.world.hands.opening.shut();
        let caller = app.calling("{\"action\":\"start\"}\n");
        app.world
            .until(|microphone| *microphone == Microphone::Opening);
        drop(caller);
        drop(open);
        // The recording it asked for starts all the same.
        app.world
            .until(|microphone| matches!(microphone, Microphone::Listening { .. }));
        assert!(app.call("stop")["data"]["id"].is_string());
    }

    #[test]
    fn a_line_over_the_limit_or_not_utf8_is_closed_unanswered() {
        let app = app();
        let mut caller = Caller::connect(&app.path).unwrap();
        caller.set_read_timeout(Some(SOON)).unwrap();
        let long = vec![b'a'; REQUEST_LIMIT as usize + 2];
        // The listener may close before the whole line is written.
        let _ = caller.write_all(&long);
        let mut line = String::new();
        let read = std::io::BufReader::new(caller).read_line(&mut line);
        assert!(matches!(read, Ok(0) | Err(_)));

        let mut caller = Caller::connect(&app.path).unwrap();
        caller.set_read_timeout(Some(SOON)).unwrap();
        caller.write_all(b"{\"action\":\"\xff\"}\n").unwrap();
        assert_eq!(rest(caller), "");
        assert_eq!(app.world.engine.read(), IDLE);
    }
}
