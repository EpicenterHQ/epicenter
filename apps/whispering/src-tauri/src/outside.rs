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
//! The socket is `run/a.sock` in the app's data directory. macOS can
//! clear an idle file from its temporary folder while the app is open.
//! Only this account can open the `run` folder. Windows has no listener yet.

#[cfg(unix)]
use std::path::PathBuf;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

/// The longest request line read, in bytes. A longer one closes the
/// connection unanswered.
#[cfg(unix)]
const REQUEST_LIMIT: u64 = 1 << 20;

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

/// The app and command share this path so they always use the same socket.
#[cfg(unix)]
pub fn socket_path(identifier: &str) -> Result<PathBuf, String> {
    let dir = data_dir(identifier)
        .ok_or_else(|| "Whispering could not find its app data directory".to_string())?;
    let path = dir.join("run").join("a.sock");
    let length = path.as_os_str().len();
    if length > PATH_LIMIT {
        return Err(format!(
            "{} is {length} bytes, and a socket path can be at most {PATH_LIMIT}",
            path.display()
        ));
    }
    Ok(path)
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
            use super::super::{data_dir, socket_path, PATH_LIMIT};

            let identifier = "so.epicenter.whispering.dev";
            let path = data_dir(identifier).unwrap().join("run/a.sock");
            if path.as_os_str().len() <= PATH_LIMIT {
                assert_eq!(socket_path(identifier), Ok(path));
            } else {
                assert!(socket_path(identifier).is_err());
            }

            let long = "x".repeat(PATH_LIMIT + 1);
            let path = data_dir(&long).unwrap().join("run/a.sock");
            assert_eq!(
                socket_path(&long),
                Err(format!(
                    "{} is {} bytes, and a socket path can be at most {PATH_LIMIT}",
                    path.display(),
                    path.as_os_str().len()
                ))
            );
        }
    }
}
