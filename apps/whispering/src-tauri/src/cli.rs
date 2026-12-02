//! The desktop program from a terminal, with no window of its own.
//!
//! ```text
//! whispering actions
//! whispering copy-latest
//! whispering transcribe-file '{"path":"/Users/me/talk.m4a"}'
//! ```
//!
//! A first word that is not a flag is a call: this process sends it to the
//! Whispering that is open (`outside.rs`), which runs the action in its
//! page as a click there would, and prints the answer. Each update is a
//! line on stderr. The answer's data goes to stdout, text as it is and
//! anything else as JSON; an error's message goes to stderr. The exit code
//! is 0 when the action answered, 2 when it never began (`NotStarted`), and
//! 1 otherwise, which includes a connection that closed with no answer.
//! Ctrl-C closes the connection, and the page stops the action.
//!
//! This side knows no action. It makes one JSON line of the action's name
//! and its input, and reads `update` and `answer` from the lines that come
//! back. With no Whispering open, it asks the system to open one out of
//! sight and waits a few seconds for it.
//!
//! ```text
//! whispering --transcribe-file talk.m4a
//! ```
//!
//! The older way in, kept until its one caller moves to `transcribe-file`.
//! It runs the model chosen in the app (`transcription.local.model` in
//! `settings.json`, or the app's default before anything is saved) in this
//! process, over any audio the decoder reads. It prints the transcript and
//! exits 0; a failure exits 1 with one sentence on stderr. The transcript
//! is the model's own words, without `dictionary.txt` or cleanup.
//!
//! A command line it cannot read exits 2.

use std::path::{Path, PathBuf};

use tauri_plugin_epicenter_transcription::{
    LocalTranscriptionSettings, ModelCache, TranscriptionError, TranscriptionHints,
    TranscriptionOutcome,
};

/// The model the app uses until another is chosen: the default of
/// `transcription.local.model` in `src/lib/data/settings.ts`, which a test
/// here reads to keep the two the same.
const DEFAULT_MODEL: &str =
    "handy-computer/parakeet-tdt-0.6b-v3-gguf@main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf";

/// What a command line asks for.
#[derive(Debug, PartialEq)]
pub enum Asked {
    /// Nothing here: the app opens as usual.
    App,
    /// `--transcribe-file <file>`.
    File(PathBuf),
    /// `<action> ['<json>']`: run an action in the open app.
    Call {
        action: String,
        input: Option<String>,
    },
}

/// Read `args` (without the program's name).
pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Asked, String> {
    let args: Vec<String> = args.into_iter().collect();
    // What the system passes always starts with a dash, so a bare first
    // word is a person's or a program's.
    if let Some(action) = args.first().filter(|first| !first.starts_with('-')) {
        return match &args[1..] {
            [] => Ok(Asked::Call {
                action: action.clone(),
                input: None,
            }),
            [input] => Ok(Asked::Call {
                action: action.clone(),
                input: Some(input.clone()),
            }),
            _ => Err("The input is one argument, a JSON object; quote it whole".to_string()),
        };
    }
    let mut asked = Asked::App;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--transcribe-file" => {
                asked = Asked::File(PathBuf::from(
                    args.next().ok_or("--transcribe-file needs a file")?,
                ))
            }
            // What the system passes: at login, and macOS's process serial number.
            crate::autostart::HIDDEN => {}
            system if system.starts_with("-psn_") => {}
            // A flag mistyped must not open the window and leave a script waiting.
            unknown if unknown.starts_with("--") => {
                return Err(format!("{unknown} is not a flag Whispering knows"))
            }
            _ => {}
        }
    }
    Ok(asked)
}

/// How long a call waits for a Whispering that was not open to take it.
#[cfg(unix)]
const WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// The setting that turns calls off, as `data/settings.ts` names it.
#[cfg(unix)]
const SETTING: &str = "outside.enabled";

/// Run `action` with `input`, JSON as typed, in the open app `identifier`,
/// and print its answer. Answers the exit code.
#[cfg(unix)]
pub fn call(identifier: &str, action: &str, input: Option<&str>) -> i32 {
    use std::io::Write;

    // Parsed and written again, so JSON typed over several lines is one line.
    let request = match input.map(serde_json::from_str::<serde_json::Value>) {
        None => serde_json::json!({ "action": action }),
        Some(Ok(input)) => serde_json::json!({ "action": action, "input": input }),
        Some(Err(error)) => {
            eprintln!("The input is not JSON: {error}");
            return 2;
        }
    };
    let mut stream = match connect(identifier) {
        Ok(stream) => stream,
        Err(message) => {
            eprintln!("{message}");
            return 2;
        }
    };
    // A line that did not arrive shows below as a connection that closed.
    let _ = writeln!(stream, "{request}");
    answer(
        std::io::BufReader::new(stream),
        &mut std::io::stdout().lock(),
        &mut std::io::stderr().lock(),
    )
}

/// Windows has no listener to call yet.
#[cfg(not(unix))]
pub fn call(_identifier: &str, _action: &str, _input: Option<&str>) -> i32 {
    eprintln!("The whispering command does not run actions on Windows yet");
    2
}

/// Connect to the open app, opening one out of sight when none answers.
#[cfg(unix)]
fn connect(identifier: &str) -> Result<std::os::unix::net::UnixStream, String> {
    use std::os::unix::net::UnixStream;

    let path = crate::outside::socket_path(identifier)?;
    if let Ok(stream) = UnixStream::connect(&path) {
        return Ok(stream);
    }
    open_hidden(identifier);
    let until = std::time::Instant::now() + WAIT;
    while std::time::Instant::now() < until {
        std::thread::sleep(std::time::Duration::from_millis(100));
        if let Ok(stream) = UnixStream::connect(&path) {
            return Ok(stream);
        }
    }
    Err(format!(
        "Whispering is not taking calls. Open Whispering, and check that its setting {SETTING} is on."
    ))
}

/// Ask the system to open Whispering with no window showing. LaunchServices
/// opens it as its own app, so the microphone and paste permissions stay
/// Whispering's and not the terminal's. One already open is left as it is.
#[cfg(target_os = "macos")]
fn open_hidden(identifier: &str) {
    use std::process::{Command, Stdio};

    let _ = Command::new("/usr/bin/open")
        .args(["-gj", "-b", identifier, "--args", crate::autostart::HIDDEN])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Elsewhere a Whispering with no window has nothing to bring it back
/// from, so the person opens it.
#[cfg(all(unix, not(target_os = "macos")))]
fn open_hidden(_identifier: &str) {}

/// Read the app's `lines` to the answer: each update to `err`, then the
/// answer's data to `out` or its error to `err`. Answers the exit code.
#[cfg(unix)]
fn answer(
    lines: impl std::io::BufRead,
    out: &mut impl std::io::Write,
    err: &mut impl std::io::Write,
) -> i32 {
    use serde_json::Value;

    /// A value as a person reads it: text as it is, anything else as JSON.
    fn text(value: &Value, pretty: bool) -> String {
        match value {
            Value::String(text) => text.clone(),
            other if pretty => serde_json::to_string_pretty(other).unwrap_or_default(),
            other => other.to_string(),
        }
    }

    for line in lines.lines() {
        let Ok(line) = line else { break };
        let frame = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null);
        if let Some(update) = frame.get("update") {
            let _ = writeln!(err, "{}", text(update, false));
            continue;
        }
        let (Some(data), Some(error)) = (
            frame.pointer("/answer/data"),
            frame.pointer("/answer/error"),
        ) else {
            let _ = writeln!(err, "Whispering sent an answer this command cannot read");
            return 1;
        };
        if error.is_null() {
            if !data.is_null() {
                let _ = writeln!(out, "{}", text(data, true).trim_end_matches('\n'));
            }
            let _ = out.flush();
            return 0;
        }
        let _ = writeln!(err, "{}", text(&error["message"], false));
        if let Some(next) = error["next"].as_str() {
            let _ = writeln!(err, "Run: {next}");
        }
        // Where in the app a person can fix it.
        if let (Some(label), Some(href)) = (
            error["fix"]["label"].as_str(),
            error["fix"]["href"].as_str(),
        ) {
            let _ = writeln!(err, "In Whispering: {label} ({href})");
        }
        return if error["name"] == "NotStarted" { 2 } else { 1 };
    }
    let _ = writeln!(
        err,
        "Whispering closed the connection before the answer; the action may still be running, or may have finished"
    );
    1
}

/// The app's local data directory for the app `identifier`, where Tauri
/// puts it, worked out without starting the app.
fn data_dir(identifier: &str) -> Option<PathBuf> {
    let home = || std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = home().map(|home| home.join("Library/Application Support"));
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".local/share")));
    #[cfg(target_os = "windows")]
    let _ = home;
    base.map(|base| base.join(identifier))
}

/// The model the app in `dir` runs: the one its settings name, or the
/// app's default when they name none.
fn chosen_model(dir: Option<&Path>) -> String {
    let named = || -> Option<String> {
        let text = std::fs::read_to_string(dir?.join("settings.json")).ok()?;
        let settings: serde_json::Value = serde_json::from_str(&text).ok()?;
        Some(
            settings
                .get("transcription.local.model")?
                .as_str()?
                .to_string(),
        )
    };
    named().unwrap_or_else(|| DEFAULT_MODEL.to_string())
}

/// Transcribe `file` with the model the app `identifier` chose, and print
/// the transcript. Answers the exit code.
pub fn run(file: PathBuf, identifier: &str) -> i32 {
    let model = chosen_model(data_dir(identifier).as_deref());
    match transcribe(&file, model) {
        Ok(text) => {
            println!("{text}");
            0
        }
        Err(message) => {
            eprintln!("{message}");
            1
        }
    }
}

/// The transcript of `file` from `model`, empty when nothing was said, or
/// the sentence that says why there is none.
fn transcribe(file: &Path, model: String) -> Result<String, String> {
    let audio = std::fs::read(file)
        .map_err(|error| format!("{} could not be read: {error}", file.display()))?;
    // No settings file: the model is dropped when this process ends.
    let cache = ModelCache::new(LocalTranscriptionSettings::load(PathBuf::new()));
    match cache.transcribe_bytes(model, &audio, TranscriptionHints::default()) {
        Ok(TranscriptionOutcome::Transcribed { text, .. }) => Ok(text.trim().to_string()),
        Ok(TranscriptionOutcome::EmptyAudio) => Ok(String::new()),
        Err(TranscriptionError::AudioReadError { message }) => Err(format!(
            "{} is not audio Whispering can read: {message}",
            file.display()
        )),
        Err(TranscriptionError::ModelUnavailable { message }) => Err(format!(
            "{message}. Open Whispering and download the model it is set to use."
        )),
        Err(
            TranscriptionError::ModelLoadError { message }
            | TranscriptionError::TranscriptionError { message },
        ) => Err(message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn with_nothing_asked_the_app_opens() {
        assert_eq!(parse(args("")), Ok(Asked::App));
        assert_eq!(parse(args("-psn_0_12345 --hidden")), Ok(Asked::App));
    }

    #[test]
    fn a_file_is_a_request() {
        assert_eq!(
            parse(args("--transcribe-file a.wav")),
            Ok(Asked::File(PathBuf::from("a.wav")))
        );
    }

    #[test]
    fn a_bare_first_word_is_a_call() {
        assert_eq!(
            parse(args("actions")),
            Ok(Asked::Call {
                action: "actions".into(),
                input: None
            })
        );
        let input = r#"{"output.sounds": false}"#;
        assert_eq!(
            parse(vec!["set".to_string(), input.to_string()]),
            Ok(Asked::Call {
                action: "set".into(),
                input: Some(input.into())
            })
        );
        assert!(parse(args("set a b")).is_err(), "input in two arguments");
    }

    /// What `answer` printed to stdout and stderr, and exited with, for the app's `lines`.
    #[cfg(unix)]
    fn answered(lines: &str) -> (String, String, i32) {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = answer(lines.as_bytes(), &mut out, &mut err);
        (
            String::from_utf8(out).unwrap(),
            String::from_utf8(err).unwrap(),
            code,
        )
    }

    #[cfg(unix)]
    #[test]
    fn updates_go_to_stderr_and_the_data_to_stdout() {
        let lines = r#"{"update":"reading"}
{"update":{"done":1}}
{"answer":{"data":"Hello there.","error":null}}
"#;
        let (out, err, code) = answered(lines);
        assert_eq!(out, "Hello there.\n");
        assert_eq!(err, "reading\n{\"done\":1}\n");
        assert_eq!(code, 0);
    }

    #[cfg(unix)]
    #[test]
    fn data_that_is_not_text_prints_as_json_and_null_prints_nothing() {
        let (out, _, code) = answered(r#"{"answer":{"data":{"recording":true},"error":null}}"#);
        assert_eq!(out, "{\n  \"recording\": true\n}\n");
        assert_eq!(code, 0);
        assert_eq!(
            answered(r#"{"answer":{"data":null,"error":null}}"#),
            (String::new(), String::new(), 0)
        );
    }

    #[cfg(unix)]
    #[test]
    fn an_error_exits_2_only_when_the_action_never_began() {
        let (out, err, code) = answered(
            r#"{"answer":{"data":null,"error":{"name":"NotStarted","message":"No action","next":"whispering actions"}}}"#,
        );
        assert_eq!(out, "");
        assert_eq!(err, "No action\nRun: whispering actions\n");
        assert_eq!(code, 2);
        let (_, err, code) = answered(
            r#"{"answer":{"data":null,"error":{"name":"NotTranscribed","message":"No model","fix":{"label":"Set up transcription","href":"/settings/transcription"}}}}"#,
        );
        assert_eq!(
            err,
            "No model\nIn Whispering: Set up transcription (/settings/transcription)\n"
        );
        assert_eq!(code, 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_connection_that_closes_with_no_answer_exits_1() {
        assert_eq!(answered("").2, 1);
        assert_eq!(answered("{\"update\":1}\n").2, 1);
        assert_eq!(answered("not a frame\n").2, 1);
        assert_eq!(answered("{\"answer\":{\"data\":1}}\n").2, 1);
    }

    #[test]
    fn a_flag_it_does_not_know_or_with_nothing_after_it_is_refused() {
        assert!(
            parse(args("--transcribe a.wav")).is_err(),
            "a mistyped flag"
        );
        assert!(
            parse(args("--transcribe-file a.wav --json")).is_err(),
            "a flag that was removed"
        );
        assert!(parse(args("--transcribe-file")).is_err());
    }

    #[test]
    fn the_model_is_the_apps_choice_or_its_default() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(chosen_model(None), DEFAULT_MODEL);
        assert_eq!(chosen_model(Some(dir.path())), DEFAULT_MODEL);
        std::fs::write(
            dir.path().join("settings.json"),
            r#"{ "transcription.local.model": "a/parakeet.gguf", "microphone": null }"#,
        )
        .unwrap();
        assert_eq!(chosen_model(Some(dir.path())), "a/parakeet.gguf");
    }

    #[test]
    fn the_default_model_is_the_one_the_page_defaults_to() {
        let settings = include_str!("../../src/lib/data/settings.ts");
        assert!(
            settings.contains(&format!("'{DEFAULT_MODEL}'")),
            "DEFAULT_MODEL no longer matches `transcription.local.model` in settings.ts"
        );
    }
}
