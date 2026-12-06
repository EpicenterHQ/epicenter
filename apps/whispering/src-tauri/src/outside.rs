//! Calls from outside the window: the `whispering` command (`cli.rs`)
//! reaches the microphone and the worker through a socket file here, and
//! Rust answers it. No window is asked, so a call works while the main
//! window is closed or loading.
//!
//! One connection is one call. The caller writes one line of JSON, the app
//! answers with one line, and the connection closes:
//!
//! ```txt
//! in    {"action":"transcribe-file","input":{"path":"/Users/me/talk.m4a"}}
//! out   {"answer":{"data":"Hello there.","error":null}}
//! ```
//!
//! A caller that leaves early changes nothing: what it asked for runs to
//! its end, and the answer goes nowhere. One that sends no line within a
//! few seconds is closed unanswered.
//!
//! The socket is `run/a.sock` in the app's data directory, bound when the
//! app starts. Nothing removes it when the app quits: the next launch
//! replaces a file nothing answers at. Only this account can open the
//! `run` folder. Windows has no listener yet.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::microphone::{Engine, Press};
use crate::settings::Settings;
use crate::worker::Worker;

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
    ("start-recording", Press::Start),
    ("stop-recording", Press::Stop),
    ("toggle-recording", Press::Toggle),
    ("cancel-recording", Press::Cancel),
];

/// The one action that takes input.
const TRANSCRIBE_FILE: &str = "transcribe-file";

/// What answers a call: the microphone, the worker, and the folder
/// `settings.json` is read from.
#[derive(Clone)]
pub struct Calls {
    pub engine: Engine,
    pub worker: Worker,
    pub data: PathBuf,
}

/// The error of a call that never began: the command exits 2 on its name.
fn not_started(message: String) -> Value {
    json!({ "name": "NotStarted", "message": message })
}

impl Calls {
    /// Answer the call `line`, `{"action": name, "input": {...}}` with
    /// `input` left out for none, as the line `{"answer": {data, error}}`.
    ///
    /// The four presses answer what a window's press is answered,
    /// `{recording, id}`, or the failure of a press that left no recording.
    /// `transcribe-file` answers the text of the audio file at an absolute
    /// `path` and nothing else, empty when no speech was heard: it saves no
    /// recording and never copies or pastes, so a caller cannot type into
    /// the app in front. A line that is no call, an unknown name and a path
    /// that is not absolute answer `NotStarted`, before anything runs.
    pub async fn answer(&self, line: &str) -> String {
        let answered = self.run(line).await;
        let (data, error) = match answered {
            Ok(data) => (data, Value::Null),
            Err(error) => (Value::Null, error),
        };
        json!({ "answer": { "data": data, "error": error } }).to_string()
    }

    async fn run(&self, line: &str) -> Result<Value, Value> {
        let asked = serde_json::from_str::<Value>(line).unwrap_or_default();
        let Some(action) = asked["action"].as_str() else {
            return Err(not_started(
                r#"A call is one line of JSON like {"action":"toggle-recording"}"#.to_string(),
            ));
        };
        if let Some((_, press)) = PRESSES.iter().find(|(name, _)| *name == action) {
            let pressed = self.engine.press(*press).await;
            return pressed
                .map(|pressed| json!(pressed))
                .map_err(|failure| json!(failure));
        }
        if action != TRANSCRIBE_FILE {
            let names = PRESSES.map(|(name, _)| name).join(", ");
            return Err(not_started(format!(
                "Whispering has no action {action:?}; it has {names}, and {TRANSCRIBE_FILE} with {{\"path\": ...}}"
            )));
        }
        // The app's working folder is not the caller's, so a relative path
        // would name some other file.
        let path = asked["input"]["path"].as_str().unwrap_or_default();
        if !Path::new(path).is_absolute() {
            return Err(not_started(format!(
                "{TRANSCRIBE_FILE} takes the audio file as a full path, like {{\"path\":\"/Users/me/talk.m4a\"}}"
            )));
        }
        let settings = Settings::read(&self.data);
        let text = self.worker.text_of(path.to_string(), settings).await;
        text.map(Value::String)
            .map_err(|message| json!({ "name": "FileNotTranscribed", "message": message }))
    }
}

/// Take calls for `calls` on the app's socket for as long as the app runs.
/// An error is why the `whispering` command cannot reach this app.
pub fn open(identifier: &str, calls: Calls) -> Result<(), String> {
    #[cfg(unix)]
    listen(socket_path(identifier)?, calls)?;
    #[cfg(not(unix))]
    let _ = (identifier, calls);
    Ok(())
}

/// Bind the socket at `path`, in a folder only this account can open, and
/// answer each call with `calls`.
#[cfg(unix)]
fn listen(path: PathBuf, calls: Calls) -> Result<(), String> {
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
                    tauri::async_runtime::spawn(serve(stream, calls.clone()));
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
/// A caller that left is found out only at the end, as a write that fails.
#[cfg(unix)]
async fn serve(stream: tokio::net::UnixStream, calls: Calls) {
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
    let answer = calls.answer(&line).await;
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
    use crate::dictionary::Transcript;
    use crate::microphone::tests::{eventually, world, World};
    use crate::microphone::Microphone;
    use crate::recordings::{self, FailedProblem, Recording};
    use crate::worker::{Delivered, Outcome};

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
        listen(app.path.clone(), app.calls()).unwrap();
        app
    }

    impl App {
        fn calls(&self) -> Calls {
            Calls {
                engine: self.world.engine.clone(),
                worker: self.world.worker.clone(),
                data: self.world.dir.path().to_path_buf(),
            }
        }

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

        /// Every `outcome` event so far, in order.
        fn told(&self) -> Vec<Option<Outcome>> {
            self.world.told.lock().unwrap().clone()
        }

        /// The note of `id` and its text.
        fn note(&self, id: &str) -> (Recording, String) {
            let mut notes = recordings::read(self.world.dir.path(), &[id.to_string()]).unwrap();
            let note = notes.pop().expect("the recording has a note");
            (note.recording, note.text)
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

    /// The recording `id` as an `outcome` event says it.
    fn said(id: &str, recording: &Recording) -> Option<Outcome> {
        Some(Outcome::Recording {
            id: id.to_string(),
            recording: recording.clone(),
        })
    }

    fn data(recording: bool, id: &Value) -> Value {
        json!({ "data": { "recording": recording, "id": id }, "error": null })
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
                id = app.call("start-recording")["data"]["id"].clone();
            }

            let kept = matches!(press, Press::Stop | Press::Toggle);
            let expected = match press {
                Press::Start => data(true, &id),
                Press::Cancel => data(false, &Value::Null),
                Press::Stop | Press::Toggle => data(false, &id),
            };
            assert_eq!(app.call(action), expected, "{action} while it records");
            assert_eq!(app.world.folder.list().unwrap().len(), usize::from(kept));
            if !kept {
                assert!(app.world.outcomes.lock().unwrap().is_empty());
                continue;
            }
            // Its note is written before the call is answered, and the
            // windows are told which recording the call made, as for any press.
            let id = id.as_str().unwrap().to_string();
            let recording = Recording::Transcribing { duration_ms: 4200 };
            assert_eq!(
                recordings::read(app.world.dir.path(), &[id.clone()]).unwrap()[0].recording,
                recording
            );
            assert_eq!(
                *app.world.outcomes.lock().unwrap(),
                [Outcome::Recording { id, recording }]
            );
        }
    }

    #[test]
    fn a_second_toggle_while_it_opens_changes_nothing_and_both_are_answered_the_one_recording() {
        let app = app();
        let open = app.world.hands.opening.shut();
        let first = app.calling("{\"action\":\"toggle-recording\"}\n");
        app.world
            .until(|microphone| *microphone == Microphone::Opening);
        let second = app.calling("{\"action\":\"toggle-recording\"}\n");
        // The second call is with the microphone before the device answers.
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(app.world.engine.read(), Microphone::Opening);
        drop(open);
        let (first, second) = (answer(first), answer(second));
        assert_eq!(first["data"]["recording"], true);
        assert_eq!(first, second);
        assert_eq!(
            app.world.hands.log(),
            ["open default"],
            "opened once, never stopped"
        );
    }

    #[test]
    fn a_microphone_that_will_not_open_is_the_call_s_error_and_is_said_to_the_windows_once() {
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
            app.call("toggle-recording"),
            json!({ "data": null, "error": failure })
        );
        let said = app.world.outcomes.lock().unwrap().clone();
        assert_eq!(
            json!(said),
            json!([{ "kind": "failed", "failure": failure }])
        );
        // The next call tries again, and nothing says the failure a second time.
        assert_eq!(app.call("toggle-recording")["data"]["recording"], true);
        assert_eq!(app.world.outcomes.lock().unwrap().len(), 1);
    }

    /// A whole take, from the command's press to the text in the app in
    /// front, through the socket, the microphone, the worker and the
    /// folder as the app runs them. Only the hardware and the network,
    /// clipboard and keyboard are stood in for.
    #[test]
    fn a_take_goes_from_the_press_to_the_paste_and_escape_is_held_only_while_it_can_cancel() {
        let mut app = app();
        let hands = app.working();
        app.world.hands.settings.lock().unwrap().as_mut().unwrap().output_paste = true;
        *hands.delivers.lock().unwrap() = Some(Ok(Delivered::Pasted));
        let escape = || app.world.keys.held().contains(&"Escape".to_string());
        assert!(!escape());

        let open = app.world.hands.opening.shut();
        let starting = app.calling("{\"action\":\"toggle-recording\"}\n");
        app.world
            .until(|microphone| *microphone == Microphone::Opening);
        assert!(escape(), "held while it opens");
        drop(open);
        let id = answer(starting)["data"]["id"].clone();
        assert!(escape(), "held while it listens");
        assert_eq!(app.call("toggle-recording"), data(false, &id));
        assert!(!escape(), "let go once it stops");

        let id = id.as_str().unwrap().to_string();
        let transcribing = Recording::Transcribing { duration_ms: 4200 };
        let pasted = Recording::Pasted {
            duration_ms: 4200,
            original: None,
            problem: None,
            reason: None,
        };
        // The new take clears the last outcome, then each step is said once.
        let said = [None, said(&id, &transcribing), said(&id, &pasted)];
        eventually(|| app.told() == said);
        assert_eq!(app.note(&id), (pasted, SAID.to_string()));
        assert_eq!(
            hands.steps(),
            [format!("transcribe {id}"), format!("deliver {SAID}, may paste")]
        );
        assert!(!escape());
    }

    #[test]
    fn a_take_under_settings_that_cannot_be_read_says_so_in_its_note_and_pastes_nothing() {
        let mut app = app();
        let hands = app.working();
        std::fs::write(app.world.dir.path().join("settings.json"), "[]").unwrap();
        let unread = Settings::read(app.world.dir.path());
        let reason = unread.clone().unwrap_err();
        *app.world.hands.settings.lock().unwrap() = unread;

        let id = app.call("toggle-recording")["data"]["id"].clone();
        assert_eq!(app.call("toggle-recording"), data(false, &id));
        let id = id.as_str().unwrap().to_string();
        let failed = Recording::Failed {
            duration_ms: 4200,
            problem: FailedProblem::NotTranscribed,
            reason,
        };
        let transcribing = Recording::Transcribing { duration_ms: 4200 };
        let said = [None, said(&id, &transcribing), said(&id, &failed)];
        eventually(|| app.told() == said);
        assert_eq!(app.note(&id), (failed, String::new()));
        assert_eq!(hands.steps(), Vec::<String>::new());
    }

    #[test]
    fn a_take_made_while_the_one_before_is_transcribed_waits_its_turn_and_both_finish() {
        let mut app = app();
        let hands = app.working();
        // The first take's transcription waits until `release` is dropped.
        let (release, held) = std::sync::mpsc::channel::<()>();
        let held = std::sync::Mutex::new(held);
        let record = |text: &'static str| {
            let id = app.call("toggle-recording")["data"]["id"].clone();
            let id = id.as_str().unwrap().to_string();
            (id, move || {
                Ok(Transcript {
                    original: text.to_string(),
                    text: text.to_string(),
                })
            })
        };
        let stop = |id: &str| assert_eq!(app.call("toggle-recording"), data(false, &json!(id)));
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
        // The second is recorded and stopped, and the first is not out yet.
        let transcribing = Recording::Transcribing { duration_ms: 4200 };
        assert_eq!(app.note(&first).0, transcribing);
        assert_eq!(app.note(&second).0, transcribing);
        assert_eq!(hands.steps(), [format!("transcribe {first}")]);
        drop(release);

        let copied = Recording::Copied {
            duration_ms: 4200,
            original: None,
            problem: None,
            reason: None,
        };
        eventually(|| app.note(&second).0 == copied);
        assert_eq!(app.note(&first), (copied.clone(), "the long one".to_string()));
        assert_eq!(app.note(&second), (copied, "the short one".to_string()));
        // The short one never reaches the clipboard first.
        assert_eq!(
            hands.steps(),
            [
                format!("transcribe {first}"),
                "deliver the long one".to_string(),
                format!("transcribe {second}"),
                "deliver the short one".to_string(),
            ]
        );
    }

    #[test]
    fn transcribe_file_answers_the_text_through_the_worker_and_saves_nothing() {
        let mut app = app();
        let hands = app.working();
        hands.hear("/tmp/silence.wav", || {
            Ok(Transcript {
                original: String::new(),
                text: String::new(),
            })
        });

        let text = |path: &str| {
            answer(app.calling(&format!(
                "{{\"action\":\"transcribe-file\",\"input\":{{\"path\":\"{path}\"}}}}\n"
            )))
        };
        assert_eq!(
            text("/tmp/talk.m4a"),
            json!({ "data": "remind me to send the invoice b4 friday", "error": null })
        );
        assert_eq!(
            text("/tmp/silence.wav"),
            json!({ "data": "", "error": null })
        );
        // A relative path names some other file from here: refused first.
        for path in ["talk.m4a", "./talk.m4a", "~/talk.m4a", ""] {
            assert_eq!(text(path)["error"]["name"], "NotStarted", "{path}");
        }
        // Settings that cannot be read transcribe nothing.
        std::fs::write(app.world.dir.path().join("settings.json"), "[]").unwrap();
        let unread = text("/tmp/talk.m4a");
        assert_eq!(unread["error"]["name"], "FileNotTranscribed", "{unread}");
        assert!(app.world.folder.list().unwrap().is_empty());
        assert!(app.world.outcomes.lock().unwrap().is_empty());
    }

    #[test]
    fn a_line_that_is_no_call_or_names_no_action_never_begins() {
        let app = app();
        for line in [
            "",
            "copy-latest",
            "[]",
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
        }
        assert_eq!(app.world.engine.read(), Microphone::Idle);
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
        listen(stale.clone(), app.calls()).unwrap();
        let mut caller = Caller::connect(&stale).unwrap();
        caller.set_read_timeout(Some(SOON)).unwrap();
        caller
            .write_all(b"{\"action\":\"stop-recording\"}\n")
            .unwrap();
        assert_eq!(answer(caller), data(false, &Value::Null));
    }

    /// A second Whispering (a development build beside the installed app)
    /// must not take the command from the one that has it.
    #[test]
    fn a_socket_that_answers_is_left_to_the_app_that_has_it() {
        let app = app();
        let second = listen(app.path.clone(), app.calls());
        assert!(second.is_err_and(|why| why.contains("another Whispering")));
        assert!(app.path.exists());
        assert_eq!(app.call("stop-recording"), data(false, &Value::Null));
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
        let caller = app.calling("{\"action\":\"stop-recording\"}\n");
        caller.shutdown(std::net::Shutdown::Write).unwrap();
        assert_eq!(answer(caller), data(false, &Value::Null));
    }

    #[test]
    fn a_caller_that_leaves_changes_nothing() {
        let app = app();
        let open = app.world.hands.opening.shut();
        let caller = app.calling("{\"action\":\"start-recording\"}\n");
        app.world
            .until(|microphone| *microphone == Microphone::Opening);
        drop(caller);
        drop(open);
        // The recording it asked for starts all the same.
        app.world
            .until(|microphone| matches!(microphone, Microphone::Listening { .. }));
        assert!(app.call("stop-recording")["data"]["id"].is_string());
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
        assert_eq!(app.world.engine.read(), Microphone::Idle);
    }
}
