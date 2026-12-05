/**
 * Dictation, as Rust says it is. Rust holds the microphone
 * (`microphone.rs`): it opens on a press, records, and hands each recording
 * to the worker (`worker.rs`), which transcribes, cleans up, delivers and
 * writes the note. This module only repeats the last thing Rust said on two
 * events: `microphone`, and `outcome`, what the latest press came to. The
 * main window and the pill each load it, and neither tells the other
 * anything. The main window's screens read it through `DictationView`
 * (`dictation-view.ts`).
 *
 * What became of a recording is its note, which a screen reads through the
 * recordings query. This module holds no recording's state. Rust says an
 * outcome once and keeps none, so a window that reloads says no failure a
 * second time.
 */
import { listen } from '@tauri-apps/api/event';
import {
	commands,
	MICROPHONE,
	type Microphone,
	OUTCOME,
} from './platform/bindings.gen.ts';
import type { Outcome } from './take-result';

function createDictation() {
	let mic = $state.raw<Microphone>({ kind: 'idle' });
	/** What the latest press came to, as Rust last said it. */
	let outcome = $state.raw<Outcome>();

	/** Take the microphone as Rust says it is now. */
	function hear(next: Microphone) {
		mic = next;
		// A press that made no recording is said until the next press, which
		// is this one. A recording keeps its own result.
		if (next.kind === 'opening' && outcome?.kind === 'failed')
			outcome = undefined;
	}

	// Listen first, then read once: an event that arrives meanwhile is newer
	// than what the read answers.
	let heard = false;
	void listen<Microphone>(MICROPHONE, ({ payload }) => {
		heard = true;
		hear(payload);
	})
		.then(() => commands.microphoneRead())
		.then((now) => {
			if (!heard) hear(now);
		});
	// Null: the latest recording was deleted, and nothing is left to say.
	void listen<Outcome | null>(OUTCOME, ({ payload }) => {
		outcome = payload ?? undefined;
	});

	return {
		/** The microphone now. */
		take: () => mic,
		/** What the latest press came to: its recording so far, or why it made none. */
		outcome: () => outcome,

		/** Clear the failure of a press that made no recording. */
		dismiss() {
			if (outcome?.kind === 'failed') outcome = undefined;
		},

		/**
		 * Transcribe the saved recording `id` again, through the worker. The
		 * list says it is busy, and the outcome says what the try comes to.
		 */
		transcribe: (id: string) => void commands.recordingTranscribe(id),
	};
}

export const dictation = createDictation();
