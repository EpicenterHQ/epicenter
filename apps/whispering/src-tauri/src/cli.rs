//! The desktop program from a terminal, with no window of its own.
//!
//! ```text
//! whispering toggle
//! ```
//!
//! A first word that is not a flag is a call: this process sends it to the
//! Whispering that is open, where Rust answers it (`outside.rs`) whatever
//! the windows are doing, and prints the answer. The answer's data
//! goes to stdout as JSON for presses or plain text for dictate. An error's
//! message goes to stderr. The exit code is 0 when the action answered, 2
//! when it never began, and 1 otherwise, which includes a
//! connection that closed with no answer. Ctrl-C cancels an open dictation.
//! Ordinary presses run to completion even when their caller leaves.
//!
//! The app knows the action names. This client sends one name, reads one
//! answer and exits. Whispering must already be open.
//!
//! A command line it cannot read exits 2.

pub const HELP: &str = "Usage: whispering [command]

Run whispering without a command to open the app. Commands require the app
to be running. Its window can be closed.

  start     Start recording or leave the current recording running.
  stop      Stop and keep the current recording.
  toggle    Start if idle, otherwise stop and keep the recording.
  cancel    Stop and discard the current recording.
  dictate   Start a new recording and print its transcript without copying.

The first four commands print JSON with recording and id. To finish dictate,
use the recording shortcut, the overlay, or whispering stop in another terminal.
Escape cancels. Errors go to stderr and return a nonzero exit code.

  -h, --help    Show this help without opening Whispering.";

/// What a command line asks for.
#[derive(Debug, PartialEq)]
pub enum Asked {
    /// Nothing here: the app opens as usual.
    App,
    Help,
    /// Run one microphone action in the open app.
    Call(String),
}

/// Read `args` (without the program's name).
pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Asked, String> {
    let mut args = args.into_iter();
    let asked = match args.next() {
        Some(flag) if matches!(flag.as_str(), "-h" | "--help") => Asked::Help,
        Some(action) if !action.starts_with('-') => Asked::Call(action),
        Some(flag) if flag == crate::autostart::HIDDEN || flag.starts_with("-psn_") => Asked::App,
        Some(flag) => {
            return Err(format!(
                "Unknown option {flag:?}. Run whispering --help for usage."
            ))
        }
        None => Asked::App,
    };
    if args.next().is_some() {
        return Err("Use one command without arguments. Run whispering --help for usage.".into());
    }
    Ok(asked)
}

#[cfg(unix)]
pub use client::call;

/// Windows has no listener to call yet.
#[cfg(not(unix))]
pub fn call(_identifier: &str, _action: &str) -> i32 {
    eprintln!("The whispering command does not run actions on Windows yet");
    2
}

/// The client: one connection to the open app, and its answer printed.
#[cfg(unix)]
mod client {
    /// Run `action` in the open app `identifier`,
    /// and print its answer. Answers the exit code.
    pub fn call(identifier: &str, action: &str) -> i32 {
        use std::io::Write;

        let request = serde_json::json!({ "action": action });
        let mut stream = match connect(identifier) {
            Ok(stream) => stream,
            Err(message) => {
                eprintln!("{message}");
                return 2;
            }
        };
        if let Err(error) = writeln!(stream, "{request}") {
            eprintln!("Could not send the command: {error}");
            return 1;
        }
        answer(
            action,
            std::io::BufReader::new(stream),
            &mut std::io::stdout().lock(),
            &mut std::io::stderr().lock(),
        )
    }

    /// Try once to connect to the open app.
    fn connect(identifier: &str) -> Result<std::os::unix::net::UnixStream, String> {
        use std::io::ErrorKind;
        use std::os::unix::net::UnixStream;

        let path = crate::outside::socket_path(identifier)?;
        UnixStream::connect(&path).map_err(|error| match error.kind() {
            ErrorKind::ConnectionRefused | ErrorKind::NotFound => {
                "Whispering is not open. Open Whispering, then run this again.".to_string()
            }
            _ => format!("{} could not be opened: {error}", path.display()),
        })
    }

    /// Read the app's one line, the answer, from `lines`: its data to `out`
    /// or its error to `err`. Answers the exit code.
    fn answer(
        action: &str,
        mut lines: impl std::io::BufRead,
        out: &mut impl std::io::Write,
        err: &mut impl std::io::Write,
    ) -> i32 {
        use serde_json::Value;

        let mut line = String::new();
        if lines.read_line(&mut line).is_err() || !line.ends_with('\n') {
            let _ = writeln!(
                err,
                "Whispering closed the connection before the answer; the action may still be running, or may have finished"
            );
            return 1;
        }
        let frame = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null);
        let (Some(data), Some(error)) = (
            frame.pointer("/answer/data"),
            frame.pointer("/answer/error"),
        ) else {
            let _ = writeln!(err, "Whispering sent an answer this command cannot read");
            return 1;
        };
        if error.is_null() {
            let written = match (action, data) {
                ("dictate", Value::String(text)) if !text.trim().is_empty() => {
                    out.write_all(text.as_bytes())
                }
                ("dictate", _) => {
                    let _ = writeln!(err, "Whispering did not return a transcript");
                    return 1;
                }
                (_, Value::Object(press))
                    if data["recording"].is_boolean()
                        && matches!(press.get("id"), Some(Value::Null | Value::String(_))) =>
                {
                    writeln!(out, "{data}")
                }
                _ => {
                    let _ = writeln!(err, "Whispering did not return the microphone state");
                    return 1;
                }
            };
            if let Err(error) = written.and_then(|_| out.flush()) {
                let _ = writeln!(err, "Could not write the answer: {error}");
                return 1;
            }
            return 0;
        }
        let _ = writeln!(
            err,
            "{}",
            error["message"]
                .as_str()
                .unwrap_or("Whispering could not run this action")
        );
        if matches!(error["name"].as_str(), Some("NotStarted" | "NoMicrophone")) {
            2
        } else {
            1
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// What `answer` printed to stdout and stderr, and exited with, for the app's `lines`.
        fn answered(action: &str, lines: &str) -> (String, String, i32) {
            let (mut out, mut err) = (Vec::new(), Vec::new());
            let code = answer(action, lines.as_bytes(), &mut out, &mut err);
            (
                String::from_utf8(out).unwrap(),
                String::from_utf8(err).unwrap(),
                code,
            )
        }

        #[test]
        fn dictate_prints_exact_text_for_a_pipe() {
            let text = "Here's a quote: \"café\".\nNext line.";
            let frame = serde_json::json!({"answer":{"data":text, "error":null}});
            assert_eq!(
                answered("dictate", &format!("{frame}\n")),
                (text.into(), String::new(), 0)
            );
        }

        #[test]
        fn only_a_complete_text_reply_can_reach_a_dictation_pipe() {
            for data in [
                serde_json::json!({"recording":false,"id":null}),
                serde_json::json!("  "),
                serde_json::Value::Null,
            ] {
                let frame = serde_json::json!({"answer":{"data":data,"error":null}});
                let (out, _, code) = answered("dictate", &format!("{frame}\n"));
                assert!(out.is_empty() && code == 1);
            }
            let frame = r#"{"answer":{"data":"truncated","error":null}}"#;
            assert_eq!(answered("dictate", frame).2, 1);
        }

        /// Only a complete microphone reply succeeds. A refusal exits 2.
        /// A lost connection exits 1. `None` leaves stderr unchecked.
        #[test]
        fn an_answer_prints_its_data_or_its_error_and_exits_with_what_happened() {
            for (row, lines, out, err, code) in [
                (
                    "microphone state",
                    r#"{"answer":{"data":{"recording":false,"id":null},"error":null}}"#,
                    "{\"id\":null,\"recording\":false}\n",
                    Some(""),
                    0,
                ),
                (
                    "null",
                    r#"{"answer":{"data":null,"error":null}}"#,
                    "",
                    None,
                    1,
                ),
                (
                    "no microphone",
                    r#"{"answer":{"data":null,"error":{"name":"NoMicrophone","message":"No microphone"}}}"#,
                    "",
                    Some("No microphone\n"),
                    2,
                ),
                (
                    "an action that never began",
                    r#"{"answer":{"data":null,"error":{"name":"NotStarted","message":"No action"}}}"#,
                    "",
                    Some("No action\n"),
                    2,
                ),
                (
                    "an action that failed",
                    r#"{"answer":{"data":null,"error":{"name":"RecordingFailed","message":"No microphone"}}}"#,
                    "",
                    Some("No microphone\n"),
                    1,
                ),
                ("no answer", "", "", None, 1),
                ("no frame", "not a frame\n", "", None, 1),
                (
                    "a frame with no error",
                    "{\"answer\":{\"data\":1}}\n",
                    "",
                    None,
                    1,
                ),
            ] {
                let input = if lines.is_empty() {
                    String::new()
                } else {
                    format!("{lines}\n")
                };
                let (printed, said, exited) = answered("start", &input);
                assert_eq!((printed.as_str(), exited), (out, code), "{row}");
                if let Some(err) = err {
                    assert_eq!(said, err, "{row}");
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn separate_app_launches_from_help_and_commands() {
        for (row, given, expected) in [
            ("nothing", args(""), Some(Asked::App)),
            ("help", args("--help"), Some(Asked::Help)),
            ("short help", args("-h"), Some(Asked::Help)),
            ("help with extra input", args("--help start"), None),
            (
                "a macOS launch flag",
                args("-psn_0_12345"),
                Some(Asked::App),
            ),
            ("a flag", args("--hidden"), Some(Asked::App)),
            ("an unknown flag", args("--dictate"), None),
            ("a flag and a file", args("--unknown some-file"), None),
            ("an action", args("stop"), Some(Asked::Call("stop".into()))),
            ("extra input", args("start {}"), None),
            ("removed file command", args("transcribe-file {}"), None),
        ] {
            assert_eq!(parse(given).ok(), expected, "{row}");
        }
    }
}
