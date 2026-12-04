/**
 * Rust presses the paste keys after the text reaches the clipboard. On macOS
 * it checks Accessibility permission on each request, since it can change
 * while Whispering is open.
 */
import { invoke } from '@tauri-apps/api/core';
import { extractErrorMessage } from 'wellcrafted/error';
import { Err, Ok } from 'wellcrafted/result';

export const paste = {
	allowed: () => invoke<boolean>('paste_allowed').catch(() => false),
	ask: () => invoke<void>('paste_ask').catch(() => {}),
	async press() {
		try {
			await invoke('paste');
			return Ok(undefined);
		} catch (cause) {
			return Err({ message: extractErrorMessage(cause) });
		}
	},
};
