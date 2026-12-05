/**
 * Whether a paste at the cursor can land, and asking for it. The worker
 * presses the paste keys itself (`paste.rs`, `worker.rs`); on macOS it checks
 * the Accessibility permission each time, since it can change while
 * Whispering is open.
 */
import { invoke } from '@tauri-apps/api/core';

export const paste = {
	allowed: () => invoke<boolean>('paste_allowed').catch(() => false),
	ask: () => invoke<void>('paste_ask').catch(() => {}),
};
