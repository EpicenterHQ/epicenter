/**
 * Dictation, as Rust says it is. Rust holds the microphone
 * (`microphone.rs`): it opens on a press, records, and hands each recording
 * to the worker (`worker.rs`), which transcribes, cleans up, delivers and
 * writes the note. This module only repeats the last thing Rust said on the
 * event `microphone`. The main window and the pill each load it, and
 * neither tells the other anything. The main window's screens read it
 * through `DictationView` (`dictation-view.ts`).
 *
 * What became of a recording is its note, which a screen reads through the
 * recordings query, and the pill from each step Rust sends (`watchPill`). A press that left
 * no note is why the microphone is idle (its `failure`), until the next
 * press.
 */
import { listen } from '@tauri-apps/api/event';
import {
	commands,
	MICROPHONE,
	type Microphone,
	type NotRecorded,
	RECORDINGS_CHANGED,
	type RecordingChanged,
} from './bindings.gen.ts';
import { isBusy, type Recording } from './result';

function createDictation() {
	let mic = $state.raw<Microphone>({ kind: 'idle' });

	// Listen first, then read once: an event that arrives meanwhile is newer
	// than what the read answers.
	let heard = false;
	void listen<Microphone>(MICROPHONE, ({ payload }) => {
		heard = true;
		mic = payload;
	})
		.then(() => commands.microphoneRead())
		.then((now) => {
			// A failure from before this window loaded is not said again.
			if (!heard) mic = now.kind === 'idle' ? { kind: 'idle' } : now;
		});

	return {
		/** The microphone now; idle, it says why the last press made no recording, when it made none. */
		microphone: () => mic,

		/** Clear the failure of a press that made no recording, in this window. */
		dismiss() {
			if (mic.kind === 'idle') mic = { kind: 'idle' };
		},
	};
}

export const dictation = createDictation();

/** A step of a recording or a retry: the recording, and what its note said then. */
export type Step = { id: string; note: Recording };

/**
 * What the pill says while the microphone is idle: why the last press made
 * no recording, else the newest recording's last step. Rust sends each
 * step as it writes it (`recordings-changed` with a note), in the order
 * written, so nothing is read here and nothing is held but the step
 * showing and which result has had its moment.
 *
 * A step is taken when its recording is the one showing or a later one
 * (an id starts with its time), so an earlier recording that finishes
 * later says nothing over a newer one. A change with no note (an edit, a
 * sweep) is no step, and one that says the recording showing is gone
 * shows nothing in its place. No event has come when the window loads, so
 * yesterday's result is never shown as if it just happened.
 */
export function watchPill() {
	let step = $state.raw<Step>();
	/** The result that had its moment or was clicked: a step, or a failure, by identity. */
	let retired = $state.raw<object>();

	void listen<RecordingChanged>(RECORDINGS_CHANGED, ({ payload }) => {
		const { id, note, gone } = payload;
		if (gone && id === step?.id) step = undefined;
		else if (id && note && (!step || id >= step.id))
			step = { id, note: note as Recording };
	});
	// A new press clears how the last one ended. A recording still being
	// worked on has not ended, and is shown again if the press comes to nothing.
	void listen<Microphone>(MICROPHONE, ({ payload }) => {
		if (payload.kind === 'opening' && step && !isBusy(step.note))
			retired = step;
	});

	/** What there is to say now, shown already or not. */
	const now = (): Step | NotRecorded | undefined => {
		const microphone = dictation.microphone();
		if (microphone.kind !== 'idle') return undefined;
		return microphone.failure ?? step;
	};

	return {
		/** What the pill says now; nothing while recording, or once it was retired. */
		result() {
			const result = now();
			return result === retired ? undefined : result;
		},
		/** The result showing has had its moment, or was clicked. */
		retire() {
			retired = now();
		},
	};
}
