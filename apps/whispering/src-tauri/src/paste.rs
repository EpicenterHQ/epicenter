//! Best-effort paste. Sending keys cannot confirm insertion. Never retry
//! or bring another app forward if the destination changes.
mod destination;
pub use destination::{clipboard_version, Destination, Skip};

use enigo::{Direction, Enigo, Key, Keyboard, Settings};
use tauri::{AppHandle, Runtime};

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    /// Whether this process may control the computer (Accessibility).
    fn AXIsProcessTrusted() -> u8;
    /// The same, and with the prompt option, has macOS ask the person and
    /// list this app under Accessibility so it can be switched on there.
    fn AXIsProcessTrustedWithOptions(
        options: core_foundation_sys::dictionary::CFDictionaryRef,
    ) -> u8;
    /// The option's key: a boolean, whether to prompt.
    static kAXTrustedCheckOptionPrompt: core_foundation_sys::string::CFStringRef;
}

/// Have macOS ask for Accessibility and add Whispering to its list. Until
/// this runs once, the list in System Settings does not show the app at
/// all, and there is nothing there to switch on.
#[cfg(target_os = "macos")]
fn prompt_for_accessibility() {
    use core_foundation_sys::base::{kCFAllocatorDefault, CFRelease};
    use core_foundation_sys::dictionary::{
        kCFTypeDictionaryKeyCallBacks, kCFTypeDictionaryValueCallBacks, CFDictionaryCreate,
    };
    use core_foundation_sys::number::kCFBooleanTrue;
    // SAFETY: a one-entry dictionary of two CoreFoundation constants, made,
    // read by the call, and released here.
    unsafe {
        let keys = [kAXTrustedCheckOptionPrompt.cast::<std::ffi::c_void>()];
        let values = [kCFBooleanTrue.cast::<std::ffi::c_void>()];
        let options = CFDictionaryCreate(
            kCFAllocatorDefault,
            keys.as_ptr(),
            values.as_ptr(),
            1,
            &kCFTypeDictionaryKeyCallBacks,
            &kCFTypeDictionaryValueCallBacks,
        );
        AXIsProcessTrustedWithOptions(options);
        CFRelease(options.cast());
    }
}

/// Where System Settings lists the apps allowed Accessibility.
#[cfg(target_os = "macos")]
const ACCESSIBILITY_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

/// Whether a paste can land: on a Mac, whether Accessibility is granted now.
/// Windows and Linux need no permission. The window reads it as a need
/// (`needs.rs`).
pub fn allowed() -> bool {
    #[cfg(target_os = "macos")]
    // SAFETY: a C function that takes nothing and reads the process's grant.
    return unsafe { AXIsProcessTrusted() } != 0;
    #[cfg(not(target_os = "macos"))]
    true
}

/// Ask for the permission and open the place the person grants it: macOS
/// lists Whispering under Accessibility, and System Settings opens there.
/// Elsewhere there is nothing to allow.
#[tauri::command]
#[specta::specta]
pub fn paste_ask<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_opener::OpenerExt;
        if !allowed() {
            prompt_for_accessibility();
        }
        app.opener()
            .open_url(ACCESSIBILITY_SETTINGS, None::<&str>)
            .map_err(|error| format!("System Settings could not be opened: {error}"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

/// Press the paste keys in the app in front. Refused when macOS has not
/// allowed it, since the press would be dropped without a word. The worker
/// calls it after the text is on the clipboard (`worker.rs`).
pub fn paste(target: &Destination, written: Option<u64>) -> Result<(), Skip> {
    if !allowed() {
        return Err(Skip::Failed("macOS has not allowed pasting.".to_string()));
    }
    let mut enigo =
        Enigo::new(&Settings::default()).map_err(|error| Skip::Failed(error.to_string()))?;
    // Key codes, not characters: the V key pastes on every keyboard layout.
    #[cfg(target_os = "macos")]
    let (modifier, v) = (Key::Meta, Key::Other(9));
    #[cfg(target_os = "windows")]
    let (modifier, v) = (Key::Control, Key::Other(0x56));
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let (modifier, v) = (Key::Control, Key::Unicode('v'));

    // Every press and release is sent even after one fails, so a failure
    // never leaves the modifier held down.
    target.check_paste(written)?;
    let modifier_down = enigo.key(modifier, Direction::Press);
    let v_down = enigo.key(v, Direction::Press);
    let v_up = enigo.key(v, Direction::Release);
    let modifier_up = enigo.key(modifier, Direction::Release);
    modifier_down
        .and(v_down)
        .and(v_up)
        .and(modifier_up)
        .map_err(|error| Skip::Failed(format!("The paste keys could not be pressed: {error}")))
}
