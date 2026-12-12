//! Where `log::warn!` and its kin go: stderr, and `whispering.log` in the
//! app's data directory, one line each. What Whispering can only log (a
//! socket that would not bind, a cancelled recording it could not delete, a
//! note it could not write) is said there and nowhere else.
//!
//! The file is appended to, and started afresh at a launch that finds it
//! over a megabyte, so it never grows without bound.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;

/// The log's file name, in the app's data directory.
pub const FILE: &str = "whispering.log";

/// A launch that finds the file longer than this starts it afresh.
const LIMIT: u64 = 1 << 20;

/// stderr, and the file when it could be opened.
struct Logger(Mutex<Option<File>>);

/// One line: when, in the shape a recording's id starts with, then the
/// level, where it was logged, and the message.
fn line(now: i64, record: &log::Record) -> String {
    let at = &crate::recordings::time_id(now)[..24];
    format!(
        "{at} {} {}: {}\n",
        record.level(),
        record.target(),
        record.args()
    )
}

impl log::Log for Logger {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        // Native warnings can quote private dictionary terms that the
        // tokenizer skipped. Keep the plugin's own diagnostics instead.
        metadata.target() != "transcribe_cpp" && metadata.level() <= log::Level::Info
    }

    fn log(&self, record: &log::Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let line = line(crate::worker::now_ms(), record);
        eprint!("{line}");
        let mut file = self.0.lock().unwrap_or_else(|gone| gone.into_inner());
        if let Some(file) = file.as_mut() {
            let _ = file.write_all(line.as_bytes());
        }
    }

    fn flush(&self) {}
}

/// Open `whispering.log` in `dir` to append to, afresh when it is over the limit.
fn open(dir: &Path) -> std::io::Result<File> {
    let path = dir.join(FILE);
    let long = std::fs::metadata(&path).is_ok_and(|file| file.len() > LIMIT);
    OpenOptions::new()
        .create(true)
        .append(!long)
        .write(true)
        .truncate(long)
        .open(path)
}

/// Send every log line from here on to stderr and to the file in `dir`. A
/// file that cannot be opened leaves stderr alone, and says so there.
pub fn start(dir: &Path) {
    let file = open(dir);
    let unopened = file.as_ref().err().map(ToString::to_string);
    // Leaked: the logger lives as long as the app.
    let logger = Box::leak(Box::new(Logger(Mutex::new(file.ok()))));
    if log::set_logger(logger).is_ok() {
        log::set_max_level(log::LevelFilter::Info);
    }
    if let Some(error) = unopened {
        log::warn!("{FILE} could not be opened: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(dir: &Path) -> String {
        std::fs::read_to_string(dir.join(FILE)).unwrap()
    }

    #[test]
    fn a_line_says_when_how_bad_where_and_what() {
        let args = format_args!("The socket could not be opened");
        let record = log::Record::builder()
            .level(log::Level::Warn)
            .target("whispering")
            .args(args)
            .build();
        assert_eq!(
            line(1_793_400_065_123, &record),
            "2026-10-30T22-41-05-123Z WARN whispering: The socket could not be opened\n"
        );
    }

    #[test]
    fn native_warnings_cannot_copy_dictionary_terms_into_the_log() {
        use log::Log;
        let dir = tempfile::tempdir().unwrap();
        let logger = Logger(Mutex::new(Some(open(dir.path()).unwrap())));
        logger.log(
            &log::Record::builder()
                .level(log::Level::Warn)
                .target("transcribe_cpp")
                .args(format_args!(
                    "parakeet: vocabulary term 'Private🦊' skipped"
                ))
                .build(),
        );
        assert!(text(dir.path()).is_empty());
        logger.log(
            &log::Record::builder()
                .level(log::Level::Warn)
                .target("whispering")
                .args(format_args!("socket error"))
                .build(),
        );
        assert!(text(dir.path()).contains("socket error"));
    }

    #[test]
    fn the_file_is_appended_to_and_started_afresh_once_it_is_long() {
        let dir = tempfile::tempdir().unwrap();
        open(dir.path()).unwrap().write_all(b"first\n").unwrap();
        open(dir.path()).unwrap().write_all(b"second\n").unwrap();
        assert_eq!(text(dir.path()), "first\nsecond\n");
        let long = vec![b'a'; LIMIT as usize + 1];
        std::fs::write(dir.path().join(FILE), long).unwrap();
        open(dir.path()).unwrap().write_all(b"third\n").unwrap();
        assert_eq!(text(dir.path()), "third\n");
    }
}
