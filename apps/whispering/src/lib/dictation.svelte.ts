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
 * recordings query, and the pill through `watchNewest`. A press that left
 * no note is why the microphone is idle (its `failure`), until the next
 * take.
 */
import { listen } from '@tauri-apps/api/event';
import {
	commands,
	MICROPHONE,
	type Microphone,
	RECORDINGS_CHANGED,
	type RecordingChanged,
} from './bindings.gen.ts';
import type { Listed } from './take-result';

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
		take: () => mic,

		/** Clear the failure of a press that made no recording, in this window. */
		dismiss() {
			if (mic.kind === 'idle') mic = { kind: 'idle' };
		},
	};
}

export const dictation = createDictation();

/**
 * The newest recording, for the pill, which shows what its note says. The
 * list is read at each `recordings-changed`, one read at a time in the
 * order the events came, so a slow read never lands over a later one.
 *
 * The newest recording is answered from the moment an event names it and
 * its note says something new, for as long as it stays the newest. So
 * nothing is answered when the window loads (yesterday's result did not
 * just happen), an earlier recording that finishes later is never
 * answered over a newer one, an edit to the text is nothing new, and when
 * the newest is deleted the one before it does not take its place.
 */
export function watchNewest() {
	let newest = $state.raw<Listed>();
	let reading = $state(0);
	/** The newest recording's id and note as last read, answered or not. */
	let known: string | undefined;
	let turn = Promise.resolve();

	const read = (changed?: string | null) => {
		reading++;
		turn = turn.then(async () => {
			const list = commands.recordingsList().catch(() => ({ data: null }));
			const last = (await list).data?.at(-1) as Listed | undefined;
			const now = JSON.stringify([last?.id, last?.note]);
			const fresh = last?.id === changed && now !== known;
			known = now;
			newest =
				last?.note && (fresh || last.id === newest?.id) ? last : undefined;
			reading--;
		});
	};
	// The first read answers nothing: it is what later ones are told from.
	void listen<RecordingChanged>(RECORDINGS_CHANGED, ({ payload }) =>
		read(payload.id),
	).then(() => read());

	return {
		/** The newest recording, once its note changed while this window was open. */
		newest: () => newest,
		/** Whether a change is still being read, so `newest` is about to be answered afresh. */
		reading: () => reading > 0,
	};
}
