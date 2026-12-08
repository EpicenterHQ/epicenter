/**
 * What a person runs from a screen or the palette, by name alone and with
 * no input: the window actions. The palette lists exactly these, and
 * `(app)/+layout.svelte` runs one through `perform`. The two that press the
 * microphone are Rust's (`microphone_press`), the same press the
 * `whispering` command and the shortcuts make.
 */
import { commands } from './bindings.gen.ts';

export const windowActions = {
	/** Start recording, or stop the recording under way. */
	'toggle-recording': () => commands.microphonePress('toggle'),
	/** Stop the recording under way, or one still starting, and keep nothing. */
	'cancel-recording': () => commands.microphonePress('cancel'),
	'copy-latest': () => commands.recordingCopyLatest(),
};

/** A window action's name: what `perform` runs and the palette lists. */
export type WindowActionName = keyof typeof windowActions;
