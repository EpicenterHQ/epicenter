/** Launch at login in the desktop app: the system's login items, from Rust (`autostart.rs`). */
import { invoke } from '@tauri-apps/api/core';
import { extractErrorMessage } from 'wellcrafted/error';
import { Err, Ok } from 'wellcrafted/result';

export const autostart = {
	enabled: () => invoke<boolean>('autostart_enabled').catch(() => false),
	async set(on: boolean) {
		try {
			await invoke('autostart_set', { on });
			return Ok(undefined);
		} catch (cause) {
			return Err({ message: extractErrorMessage(cause) });
		}
	},
};
