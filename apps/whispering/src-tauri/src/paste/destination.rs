//! A short-lived snapshot for one Stop. Never persist or log the app.
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(target_os = "macos")]
mod platform {
    use objc2::rc::Retained;
    use objc2_app_kit::{NSPasteboard, NSRunningApplication, NSWorkspace};

    pub type App = Retained<NSRunningApplication>;

    pub fn foreground() -> Option<App> {
        let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
        // NSRunningApplication equality compares instances, even across PID reuse.
        (!app.isTerminated() && app != NSRunningApplication::currentApplication()).then_some(app)
    }

    pub fn clipboard_version() -> Option<u64> {
        NSPasteboard::generalPasteboard()
            .changeCount()
            .try_into()
            .ok()
    }
}

#[cfg(windows)]
mod platform {
    use windows::Win32::{
        System::DataExchange::GetClipboardSequenceNumber,
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
    };

    // Windows gives us the foreground window along with its owning process.
    pub type App = (u32, usize);

    pub fn foreground() -> Option<App> {
        // SAFETY: the handle is borrowed and never dereferenced. A disappearing
        // window gives zero, and pid is valid for the duration of the call.
        unsafe {
            let window = GetForegroundWindow();
            let mut pid = 0;
            if window.0.is_null()
                || GetWindowThreadProcessId(window, Some(&mut pid)) == 0
                || pid == 0
                || pid == std::process::id()
            {
                return None;
            }
            Some((pid, window.0 as usize))
        }
    }

    pub fn clipboard_version() -> Option<u64> {
        // SAFETY: no arguments. Zero means no clipboard access.
        let version = unsafe { GetClipboardSequenceNumber() };
        (version != 0).then_some(version.into())
    }
}

// Retain the existing window-focus check alone on other desktops.
#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    pub type App = ();
    pub fn foreground() -> Option<App> {
        Some(())
    }
    pub fn clipboard_version() -> Option<u64> {
        Some(0)
    }
}

pub use platform::clipboard_version;

static LATEST: AtomicU64 = AtomicU64::new(0);

pub struct Destination {
    app: Option<platform::App>,
    version: Option<u64>,
    sequence: u64,
}

impl std::fmt::Debug for Destination {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Destination")
    }
}

#[derive(Debug, PartialEq)]
pub enum Skip {
    Manual(String),
    Preserve,
    Unavailable(String),
    Failed(String),
}

impl Destination {
    #[cfg(test)]
    pub(crate) fn fixture() -> Self {
        Self {
            app: None,
            version: None,
            sequence: 0,
        }
    }

    pub fn capture() -> Self {
        Self {
            sequence: LATEST.fetch_add(1, Ordering::Relaxed) + 1,
            app: platform::foreground(),
            version: clipboard_version(),
        }
    }

    pub fn may_copy(&self) -> Result<bool, String> {
        self.check_version(self.version)
    }

    pub fn check_version(&self, expected: Option<u64>) -> Result<bool, String> {
        check_copy(
            self.sequence,
            LATEST.load(Ordering::Relaxed),
            expected,
            clipboard_version(),
        )
    }

    pub fn check_paste(&self, written: Option<u64>) -> Result<(), Skip> {
        let current = platform::foreground();
        if !self.check_version(written).map_err(Skip::Unavailable)? {
            return Err(Skip::Preserve);
        }
        check_app(self.app.as_ref(), current.as_ref())
    }
}

fn check_app<T: PartialEq>(before: Option<&T>, now: Option<&T>) -> Result<(), Skip> {
    let shortcut = if cfg!(target_os = "macos") {
        "⌘V"
    } else {
        "Ctrl+V"
    };
    match (before, now) {
        (Some(a), Some(b)) if a == b => Ok(()),
        // Windows also checks the top-level window within the same process.
        (Some(_), Some(_)) if cfg!(windows) => Err(Skip::Manual(format!(
            "Window changed. Press {shortcut} to paste."
        ))),
        (Some(_), Some(_)) => Err(Skip::Manual(format!(
            "You switched apps. Press {shortcut} to paste."
        ))),
        _ => Err(Skip::Failed(format!("Press {shortcut} to paste."))),
    }
}

fn check_copy(id: u64, latest: u64, before: Option<u64>, now: Option<u64>) -> Result<bool, String> {
    if id != latest {
        return Ok(false);
    }
    match (before, now) {
        (Some(a), Some(b)) => Ok(a == b),
        _ => Err("Clipboard unavailable. Copy this text from History.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_known_matching_app_qualifies() {
        assert!(check_app(Some(&1), Some(&1)).is_ok());
        let changed = check_app(Some(&1), Some(&2)).unwrap_err();
        #[cfg(target_os = "macos")]
        assert_eq!(
            changed,
            Skip::Manual("You switched apps. Press ⌘V to paste.".into())
        );
        #[cfg(windows)]
        assert_eq!(
            changed,
            Skip::Manual("Window changed. Press Ctrl+V to paste.".into())
        );
        for (before, now) in [(Some(&1), None), (None, Some(&1)), (None, None)] {
            let unknown = check_app(before, now).unwrap_err();
            assert_ne!(unknown, changed);
            assert!(matches!(unknown, Skip::Failed(_)));
        }
    }

    #[test]
    fn newer_stop_or_changed_clipboard_wins() {
        assert_eq!(check_copy(2, 2, Some(7), Some(7)), Ok(true));
        assert_eq!(check_copy(1, 2, Some(7), Some(7)), Ok(false));
        assert_eq!(check_copy(2, 2, Some(7), Some(8)), Ok(false));
        assert!(check_copy(2, 2, None, None).is_err());
    }
}
