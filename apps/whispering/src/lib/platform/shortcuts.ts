/** The global shortcuts in the desktop app: Rust holds the keys and sends each press to the microphone (`shortcuts.rs`). */
import { invoke } from '@tauri-apps/api/core';

/** What a shortcut does. */
export type ShortcutName =
	/** Starts a take, and stops it. */
	| 'toggle'
	/** Records while the keys are down. */
	| 'hold'
	/** Throws away the take under way. Held only while one records. */
	| 'cancel';

export const shortcuts = {
	/** Hold the supplied keys and report why any could not be held. An empty chord releases that shortcut. */
	set: (keys: Record<ShortcutName, string>) =>
		invoke<Partial<Record<ShortcutName, string>>>('shortcuts_set', {
			shortcuts: keys,
		}),
};
