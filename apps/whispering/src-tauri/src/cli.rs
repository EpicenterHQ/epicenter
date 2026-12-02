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
//! back. It connects once and requires Whispering to be open.
//!
//! A command line it cannot read exits 2.

/// What a command line asks for.
#[derive(Debug, PartialEq)]
pub enum Asked {
    /// Nothing here: the app opens as usual.
    App,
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
    Ok(Asked::App)
}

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

/// Try once to connect to the open app.
#[cfg(unix)]
fn connect(identifier: &str) -> Result<std::os::unix::net::UnixStream, String> {
    use std::io::ErrorKind;
    use std::os::unix::net::UnixStream;

    let path = crate::outside::socket_path(identifier)?;
    UnixStream::connect(&path).map_err(|error| match error.kind() {
        ErrorKind::ConnectionRefused | ErrorKind::NotFound =>
            "Whispering is not open, or its setting outside.enabled is off. Open Whispering, then run this again."
                .to_string(),
        _ => format!("{} could not be opened: {error}", path.display()),
    })
}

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

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn without_a_bare_first_word_the_app_opens() {
        for line in ["", "-psn_0_12345", "--hidden", "--unknown some-file"] {
            assert_eq!(parse(args(line)), Ok(Asked::App), "{line}");
        }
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
}
