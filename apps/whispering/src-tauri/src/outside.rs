//! Calls from outside the window: the `whispering` command (`cli.rs`)
//! reaches the page's actions through a socket file here.
//!
//! One connection is one call. The caller writes one line; the page answers
//! with lines of its own, and the last one closes the connection. This
//! module moves those lines and reads none of them: what a line means is
//! the page's (`src/lib/run.ts`) and the caller's.
//!
//! The socket exists only while the main window's page listens. The page
//! asks (`outside_listen`) and stops (`outside_stop`), and a page that
//! starts loading has stopped ([`Outside::page_gone`]), so a connection is
//! accepted only when a page can answer it. A call under way lives as long
//! as that page: stopping leaves it to answer, and a page load closes it
//! with no answer, which the caller reads as "it may have run".
//!
//! The socket is a file in a folder only this person can open, never a
//! port, so no website and no other account can reach it. Windows has no
//! listener yet.

use std::path::PathBuf;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

/// The longest request line read, in bytes. A longer one closes the
/// connection unanswered.
#[cfg(unix)]
const REQUEST_LIMIT: u64 = 1 << 20;

/// The socket's file name, short because the whole path has a limit.
#[cfg(unix)]
const FILE: &str = "actions.sock";

/// The longest socket path the system takes, in bytes.
#[cfg(unix)]
const PATH_LIMIT: usize = if cfg!(target_os = "macos") { 103 } else { 107 };

/// What the page hears.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ToPage {
    /// A caller's request line, and the id its answer goes back under.
    Call { id: u64, line: String },
    /// The caller of `id` left before its answer.
    Closed { id: u64 },
}

/// Where the socket is for the app `identifier`: a per-person folder the
/// system already keeps private, worked out the same way by the app and by
/// the command, whatever `TMPDIR` a shell has set.
#[cfg(unix)]
pub fn socket_path(identifier: &str) -> Result<PathBuf, String> {
    let path = private_dir()?.join(identifier).join(FILE);
    let length = path.as_os_str().len();
    if length > PATH_LIMIT {
        return Err(format!(
            "{} is {length} bytes, and a socket path can be at most {PATH_LIMIT}",
            path.display()
        ));
    }
    Ok(path)
}

/// This person's temporary folder, from the system and not from `TMPDIR`.
#[cfg(target_os = "macos")]
fn private_dir() -> Result<PathBuf, String> {
    use std::os::unix::ffi::OsStringExt;

    let mut buffer = vec![0u8; libc::PATH_MAX as usize];
    // SAFETY: `confstr` writes at most `buffer.len()` bytes into `buffer`.
    let length = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            buffer.as_mut_ptr().cast(),
            buffer.len(),
        )
    };
    if length == 0 || length > buffer.len() {
        return Err("macOS did not say where this account's temporary folder is".to_string());
    }
    // The length counts the closing NUL.
    buffer.truncate(length - 1);
    Ok(PathBuf::from(std::ffi::OsString::from_vec(buffer)))
}

/// This person's runtime folder, which the session makes for them alone.
#[cfg(all(unix, not(target_os = "macos")))]
fn private_dir() -> Result<PathBuf, String> {
    std::env::var_os("XDG_RUNTIME_DIR")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| {
            "XDG_RUNTIME_DIR is not set, so there is no private folder for the socket".to_string()
        })
}

/// The listener, and the calls under way.
#[derive(Default)]
pub struct Outside(#[cfg(unix)] std::sync::Arc<std::sync::Mutex<unix::Inner>>);

impl Outside {
    /// The page that listened is gone: stop listening, and close every call
    /// it had not answered.
    pub fn page_gone(&self) {
        #[cfg(unix)]
        {
            let mut inner = unix::lock(&self.0);
            inner.listening = None;
            inner.calls.clear();
        }
    }
}

/// Take calls for the app's page, sending each down `events`, until
/// `outside_stop` names the same channel or the page loads again. A second
/// call replaces the first.
#[tauri::command]
pub async fn outside_listen<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    outside: State<'_, Outside>,
    events: Channel<ToPage>,
) -> Result<(), String> {
    #[cfg(unix)]
    {
        let path = socket_path(&app.config().identifier)?;
        let page = events.id();
        outside.listen(path, page, move |event| {
            let _ = events.send(event);
        })
    }
    #[cfg(not(unix))]
    {
        let _ = (app, outside, events);
        Ok(())
    }
}

/// Stop taking calls, if `page` is the channel that listens now. Calls
/// under way still answer.
#[tauri::command]
pub fn outside_stop(outside: State<'_, Outside>, page: u32) {
    #[cfg(unix)]
    outside.stop(page);
    #[cfg(not(unix))]
    let _ = (outside, page);
}

/// Write `line` to the caller of `id`; `last` closes the connection after
/// it. A caller that already left is not an error.
#[tauri::command]
pub fn outside_send(outside: State<'_, Outside>, id: u64, line: String, last: bool) {
    #[cfg(unix)]
    outside.send(id, line, last);
    #[cfg(not(unix))]
    let _ = (outside, id, line, last);
}

#[cfg(unix)]
mod unix {
    use std::collections::HashMap;
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex, MutexGuard};

    use tauri::async_runtime::JoinHandle;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::{UnixListener, UnixStream};
    use tokio::sync::mpsc;

    use super::{Outside, ToPage, REQUEST_LIMIT};

    #[derive(Default)]
    pub(super) struct Inner {
        pub(super) listening: Option<Listening>,
        /// Each call under way, with where its answer's lines go. Dropping
        /// one closes its connection once the lines already sent are written.
        pub(super) calls: HashMap<u64, mpsc::UnboundedSender<String>>,
        last_id: u64,
    }

    /// The socket, bound for one page. Dropping it stops accepting and
    /// removes the file.
    pub(super) struct Listening {
        /// The id of the channel the page listens on.
        page: u32,
        accepting: JoinHandle<()>,
        path: PathBuf,
    }

    impl Drop for Listening {
        fn drop(&mut self) {
            self.accepting.abort();
            let _ = std::fs::remove_file(&self.path);
        }
    }

    pub(super) fn lock(inner: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
        inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    type Emit = Arc<dyn Fn(ToPage) + Send + Sync>;

    impl Outside {
        /// Bind the socket at `path` for `page`, handing what callers send
        /// to `emit`. Must run inside the async runtime.
        pub(super) fn listen(
            &self,
            path: PathBuf,
            page: u32,
            emit: impl Fn(ToPage) + Send + Sync + 'static,
        ) -> Result<(), String> {
            let mut inner = lock(&self.0);
            // First, so the old listener's drop cannot remove the new file.
            inner.listening = None;
            let folder = path.parent().unwrap_or(&path);
            let private = std::fs::Permissions::from_mode(0o700);
            std::fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(folder)
                // A folder already there keeps its old mode until this.
                .and_then(|()| std::fs::set_permissions(folder, private))
                .map_err(|error| format!("{} could not be made: {error}", folder.display()))?;
            // A file left by a Whispering that did not stop cleanly. The
            // single-instance plugin makes this the only one running.
            let _ = std::fs::remove_file(&path);
            let listener = UnixListener::bind(&path)
                .map_err(|error| format!("{} could not be opened: {error}", path.display()))?;
            let emit: Emit = Arc::new(emit);
            let shared = self.0.clone();
            let accepting = tauri::async_runtime::spawn(async move {
                loop {
                    match listener.accept().await {
                        Ok((stream, _)) => {
                            tauri::async_runtime::spawn(serve(
                                stream,
                                page,
                                shared.clone(),
                                emit.clone(),
                            ));
                        }
                        // Out of file descriptors, say: wait for some to
                        // close rather than spin on the same failure.
                        Err(_) => tokio::time::sleep(std::time::Duration::from_millis(100)).await,
                    }
                }
            });
            inner.listening = Some(Listening {
                page,
                accepting,
                path,
            });
            Ok(())
        }

        pub(super) fn stop(&self, page: u32) {
            let mut inner = lock(&self.0);
            if inner.listening.as_ref().is_some_and(|now| now.page == page) {
                inner.listening = None;
            }
        }

        pub(super) fn send(&self, id: u64, line: String, last: bool) {
            let mut inner = lock(&self.0);
            let call = if last {
                inner.calls.remove(&id)
            } else {
                inner.calls.get(&id).cloned()
            };
            if let Some(call) = call {
                let _ = call.send(line);
            }
        }
    }

    /// One call: read the caller's line, hand it to the page, write what the
    /// page sends back, and tell the page if the caller leaves first.
    async fn serve(stream: UnixStream, page: u32, inner: Arc<Mutex<Inner>>, emit: Emit) {
        let (read, mut write) = stream.into_split();
        let mut read = BufReader::new(read);
        let mut request = Vec::new();
        let whole = (&mut read)
            .take(REQUEST_LIMIT + 1)
            .read_until(b'\n', &mut request)
            .await;
        // No newline: the caller left, or the line is over the limit.
        if whole.is_err() || request.pop() != Some(b'\n') {
            return;
        }
        let line = String::from_utf8_lossy(&request).into_owned();
        let (lines, mut answer) = mpsc::unbounded_channel();
        let id = {
            let mut inner = lock(&inner);
            // The page stopped listening while this line was on its way.
            if inner.listening.as_ref().map(|now| now.page) != Some(page) {
                return;
            }
            inner.last_id += 1;
            let id = inner.last_id;
            inner.calls.insert(id, lines);
            id
        };
        emit(ToPage::Call { id, line });
        let mut more = [0u8; 256];
        loop {
            tokio::select! {
                line = answer.recv() => match line {
                    Some(line) => {
                        if write.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                            break;
                        }
                    }
                    // The page sent its last line, or is gone.
                    None => {
                        let _ = write.shutdown().await;
                        return;
                    }
                },
                // Anything after the request line is ignored; the end is the caller leaving.
                heard = read.read(&mut more) => if matches!(heard, Ok(0) | Err(_)) {
                    break;
                },
            }
        }
        if lock(&inner).calls.remove(&id).is_some() {
            emit(ToPage::Closed { id });
        }
    }

    #[cfg(test)]
    mod tests {
        use std::io::{BufRead, Read, Write};
        use std::os::unix::net::UnixStream as Caller;
        use std::sync::mpsc::{channel, Receiver};
        use std::time::Duration;

        use super::*;

        const SOON: Duration = Duration::from_secs(5);

        /// A listener in a folder of its own, and what its page hears.
        fn listening(page: u32) -> (tempfile::TempDir, PathBuf, Outside, Receiver<ToPage>) {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("private").join("s");
            let outside = Outside::default();
            let (heard, events) = channel();
            let bound = tauri::async_runtime::block_on(async {
                outside.listen(path.clone(), page, move |event| {
                    let _ = heard.send(event);
                })
            });
            assert_eq!(bound, Ok(()));
            (dir, path, outside, events)
        }

        fn call(path: &PathBuf, line: &str) -> Caller {
            let mut caller = Caller::connect(path).unwrap();
            caller.set_read_timeout(Some(SOON)).unwrap();
            caller.write_all(line.as_bytes()).unwrap();
            caller
        }

        fn rest(caller: Caller) -> String {
            let mut text = String::new();
            std::io::BufReader::new(caller)
                .read_to_string(&mut text)
                .unwrap();
            text
        }

        #[test]
        fn a_line_reaches_the_page_and_its_answer_closes_the_call() {
            let (_dir, path, outside, events) = listening(1);
            let caller = call(&path, "{\"action\":\"x\"}\n");
            let Ok(ToPage::Call { id, line }) = events.recv_timeout(SOON) else {
                panic!("the page heard no call");
            };
            assert_eq!(line, "{\"action\":\"x\"}");
            outside.send(id, "{\"update\":1}".into(), false);
            outside.send(id, "{\"answer\":2}".into(), true);
            assert_eq!(rest(caller), "{\"update\":1}\n{\"answer\":2}\n");
            // A line after the last one goes nowhere.
            outside.send(id, "late".into(), true);
        }

        #[test]
        fn the_folder_is_this_persons_alone() {
            let (_dir, path, _outside, _events) = listening(1);
            let mode = std::fs::metadata(path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o700);
        }

        #[test]
        fn a_caller_that_leaves_is_told_to_the_page_once() {
            let (_dir, path, outside, events) = listening(1);
            let caller = call(&path, "go\n");
            let Ok(ToPage::Call { id, .. }) = events.recv_timeout(SOON) else {
                panic!("the page heard no call");
            };
            drop(caller);
            assert_eq!(events.recv_timeout(SOON), Ok(ToPage::Closed { id }));
            outside.send(id, "too late".into(), true);
            assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
        }

        #[test]
        fn stopping_removes_the_socket_and_leaves_a_call_to_answer() {
            let (_dir, path, outside, events) = listening(7);
            let caller = call(&path, "go\n");
            let Ok(ToPage::Call { id, .. }) = events.recv_timeout(SOON) else {
                panic!("the page heard no call");
            };
            outside.stop(8);
            assert!(path.exists(), "another channel's stop is not this one's");
            outside.stop(7);
            assert!(!path.exists());
            assert!(Caller::connect(&path).is_err());
            outside.send(id, "done".into(), true);
            assert_eq!(rest(caller), "done\n");
        }

        #[test]
        fn a_page_that_loads_again_closes_its_calls_unanswered() {
            let (_dir, path, outside, events) = listening(1);
            let caller = call(&path, "go\n");
            assert!(matches!(events.recv_timeout(SOON), Ok(ToPage::Call { .. })));
            outside.page_gone();
            assert_eq!(rest(caller), "");
            assert!(!path.exists());
        }

        #[test]
        fn listening_again_replaces_a_socket_left_behind() {
            let (_dir, path, outside, _events) = listening(1);
            let (heard, events) = channel();
            let bound = tauri::async_runtime::block_on(async {
                outside.listen(path.clone(), 2, move |event| {
                    let _ = heard.send(event);
                })
            });
            assert_eq!(bound, Ok(()));
            let _caller = call(&path, "again\n");
            assert!(matches!(events.recv_timeout(SOON), Ok(ToPage::Call { .. })));
        }

        #[test]
        fn a_line_over_the_limit_is_closed_unanswered() {
            let (_dir, path, _outside, events) = listening(1);
            let mut caller = Caller::connect(&path).unwrap();
            caller.set_read_timeout(Some(SOON)).unwrap();
            let long = vec![b'a'; REQUEST_LIMIT as usize + 2];
            // The listener may close before the whole line is written.
            let _ = caller.write_all(&long);
            let mut line = String::new();
            let read = std::io::BufReader::new(caller).read_line(&mut line);
            assert!(matches!(read, Ok(0) | Err(_)));
            assert!(events.recv_timeout(Duration::from_millis(100)).is_err());
        }

        #[test]
        fn the_socket_path_fits_or_says_why() {
            assert!(super::super::socket_path("so.epicenter.whispering.dev").is_ok());
            let long = "x".repeat(120);
            let refused = super::super::socket_path(&long).unwrap_err();
            assert!(refused.contains("at most"), "{refused}");
        }
    }
}
