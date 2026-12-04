/**
 * Cleanup in the desktop app, through its one command (`cleanup.rs`). Rust
 * reads the settings, the prompt, the dictionary and the API key itself,
 * asks the chat model and judges its answer; the page passes the text and
 * gets back what became of it. The built-in prompt is Rust's too, so the
 * settings screen shows the one cleanup uses.
 */
import { Channel } from '@tauri-apps/api/core';
import { extractErrorMessage } from 'wellcrafted/error';
import { Ok, tryAsync } from 'wellcrafted/result';
import {
	type Cleanup,
	commands,
	DEFAULT_CLEANUP_PROMPT,
} from './bindings.gen.ts';

export { DEFAULT_CLEANUP_PROMPT };

export const cleanup = {
	/**
	 * `text` cleaned up, or why it was not: skipped, with nothing wrong, or
	 * not cleaned, with the reason. `onAsking` runs once when the chat model
	 * is about to be asked, and never when cleanup is skipped.
	 */
	async clean(text: string, onAsking?: () => void): Promise<Cleanup> {
		// A word that arrives after the answer is late: cleanup is over.
		let answered = false;
		const asking = new Channel<null>(() => {
			if (!answered) onAsking?.();
		});
		const { data } = await tryAsync({
			try: () => commands.cleanup(text, asking),
			// The command answers every failure itself; this is the call not arriving.
			catch: (cause) =>
				Ok<Cleanup>({
					outcome: 'notCleaned',
					problem: 'NotCleaned',
					reason: extractErrorMessage(cause),
					fixable: false,
				}),
		});
		answered = true;
		return data;
	},
};
