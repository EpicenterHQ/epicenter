/**
 * Cleanup in the desktop app, through its one command (`cleanup.rs`). Rust
 * reads the settings, the prompt, the dictionary and the API key itself,
 * asks the chat model and judges its answer; the page passes the text and
 * gets back what became of it. The built-in prompt is Rust's too, so the
 * settings screen shows the one cleanup uses.
 */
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
	 * not cleaned, with the reason.
	 */
	async clean(text: string): Promise<Cleanup> {
		const { data } = await tryAsync({
			try: () => commands.cleanup(text),
			// The command answers every failure itself; this is the call not arriving.
			catch: (cause) =>
				Ok<Cleanup>({
					outcome: 'notCleaned',
					reason: extractErrorMessage(cause),
				}),
		});
		return data;
	},
};
