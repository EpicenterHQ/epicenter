//! The desktop program from a terminal, with no window of its own.
//!
//! ```text
//! whispering toggle-recording
//! ```
//!
//! A first word that is not a flag is a call: this process sends it to the
//! Whispering that is open, where Rust answers it (`outside.rs`) whatever
//! the windows are doing, and prints the answer. The answer's data
//! goes to stdout as JSON; an error's
//! message goes to stderr. The exit code is 0 when the action answered, 2
//! when it never began (`NotStarted`), and 1 otherwise, which includes a
//! connection that closed with no answer. Ctrl-C stops nothing: the action
//! runs to its end in the app, and its answer is dropped.
//!
//! The app knows the action names. This client sends one name, reads one
//! answer and exits. Whispering must already be open.
//!
//! A command line it cannot read exits 2.

/// What a command line asks for.
#[derive(Debug, PartialEq)]
pub enum Asked {
    /// Nothing here: the app opens as usual.
    App,
    /// Run one microphone action in the open app.
    Call(String),
}

/// Read `args` (without the program's name).
pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Asked, String> {
    let mut args = args.into_iter();
    match args.next() {
        Some(action) if !action.starts_with('-') => {
            if args.next().is_some() {
                return Err("Whispering takes one recording action with no arguments".into());
            }
            Ok(Asked::Call(action))
        }
        _ => Ok(Asked::App),
    }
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
        // A line that did not arrive shows below as a connection that closed.
        let _ = writeln!(stream, "{request}");
        answer(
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
        mut lines: impl std::io::BufRead,
        out: &mut impl std::io::Write,
        err: &mut impl std::io::Write,
    ) -> i32 {
        use serde_json::Value;

        let mut line = String::new();
        if !matches!(lines.read_line(&mut line), Ok(read) if read > 0) {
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
            if !data.is_null() {
                let _ = writeln!(out, "{data:#}");
            }
            let _ = out.flush();
            return 0;
        }
        let _ = writeln!(
            err,
            "{}",
            error["message"]
                .as_str()
                .unwrap_or("Whispering could not run this action")
        );
        if error["name"] == "NotStarted" {
            2
        } else {
            1
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// What `answer` printed to stdout and stderr, and exited with, for the app's `lines`.
        fn answered(lines: &str) -> (String, String, i32) {
            let (mut out, mut err) = (Vec::new(), Vec::new());
            let code = answer(lines.as_bytes(), &mut out, &mut err);
            (
                String::from_utf8(out).unwrap(),
                String::from_utf8(err).unwrap(),
                code,
            )
        }

        /// A press prints JSON and null prints nothing; an
        /// error exits 2 only when the action never began, and a connection
        /// that closes with no answer exits 1. `None` leaves stderr unchecked.
        #[test]
        fn an_answer_prints_its_data_or_its_error_and_exits_with_what_happened() {
            for (row, lines, out, err, code) in [
                (
                    "microphone state",
                    r#"{"answer":{"data":{"recording":false,"id":null},"error":null}}"#,
                    "{\n  \"id\": null,\n  \"recording\": false\n}\n",
                    Some(""),
                    0,
                ),
                (
                    "null",
                    r#"{"answer":{"data":null,"error":null}}"#,
                    "",
                    Some(""),
                    0,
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
                let (printed, said, exited) = answered(lines);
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
    fn without_a_bare_first_word_the_app_opens_and_with_one_it_is_a_call() {
        for (row, given, expected) in [
            ("nothing", args(""), Some(Asked::App)),
            (
                "a macOS launch flag",
                args("-psn_0_12345"),
                Some(Asked::App),
            ),
            ("a flag", args("--hidden"), Some(Asked::App)),
            (
                "an unknown flag and a file",
                args("--unknown some-file"),
                Some(Asked::App),
            ),
            (
                "an action",
                args("stop-recording"),
                Some(Asked::Call("stop-recording".into())),
            ),
            ("extra input", args("start-recording {}"), None),
            ("removed file command", args("transcribe-file {}"), None),
        ] {
            assert_eq!(parse(given).ok(), expected, "{row}");
        }
    }
}
