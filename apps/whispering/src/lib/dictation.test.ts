/**
 * What a window keeps of dictation: the microphone as Rust last said it,
 * and, for the pill, which recording's note it shows. The microphone's own
 * rules are tested in Rust (`microphone.rs`), and what the worker does and
 * writes in `worker.rs`.
 */
import { beforeAll, expect, mock, spyOn, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import {
	commands,
	MICROPHONE,
	type Microphone,
	RECORDINGS_CHANGED,
} from './bindings.gen.ts';
import type {
	dictation as Dictation,
	watchPill as WatchPill,
} from './dictation.svelte';
import type { Recording } from './result';

// Runes in `.svelte.ts` need Svelte's compiler before Bun can run them.
plugin({
	name: 'svelte-runes',
	setup(build) {
		build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
			const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(
				await Bun.file(path).text(),
			);
			const { js: out } = compileModule(js, { filename: path });
			return { contents: out.code, loader: 'js' };
		});
	},
});

/** Let every pending promise callback run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

/** What the page listens for, by event: the module's listener, and the pill's. */
const listening = new Map<string, ((event: { payload: unknown }) => void)[]>();
const send = (event: string, payload: unknown) => {
	for (const handle of listening.get(event) ?? []) handle({ payload });
};
/** Send the page the microphone as Rust would. */
const say = (microphone: Microphone) => send(MICROPHONE, microphone);

/** Say the worker wrote `note` to the recording `id`: a step of a recording or a retry. */
const step = (id: string, note: Recording) =>
	send(RECORDINGS_CHANGED, { id, note, gone: false });
/** Say the recording `id` changed some other way: an edit, a cancelled recording's audio, the worker done. */
const change = (id: string | null) =>
	send(RECORDINGS_CHANGED, { id, note: null, gone: false });
/** Say the recording `id` was deleted. */
const gone = (id: string) =>
	send(RECORDINGS_CHANGED, { id, note: null, gone: true });

const TRANSCRIBING: Recording = { status: 'transcribing', durationMs: 1000 };
const COPIED: Recording = { status: 'copied', durationMs: 1000 };
const FAILED: Recording = {
	status: 'failed',
	durationMs: 1000,
	problem: 'NotTranscribed',
	reason: 'The server answered 500',
};

const LISTENING: Microphone = {
	kind: 'listening',
	startedAt: 0,
	level: 0,
	silent: false,
};

let dictation: typeof Dictation;
let watchPill: typeof WatchPill;

/** Load the module afresh, as a window that just opened does, with what the first read answers. */
async function load(read: Promise<Microphone>) {
	spyOn(commands, 'microphoneRead').mockReturnValue(
		read as ReturnType<typeof commands.microphoneRead>,
	);
	delete require.cache[require.resolve('./dictation.svelte.ts')];
	listening.clear();
	({ dictation, watchPill } = await import('./dictation.svelte'));
	await settled();
}

/** The pill in a window that just loaded, with the microphone idle. */
async function pill() {
	await load(Promise.resolve({ kind: 'idle', failure: null }));
	return watchPill();
}

beforeAll(() => {
	mock.module('@tauri-apps/api/event', () => ({
		listen: async (
			event: string,
			handle: (event: { payload: unknown }) => void,
		) => {
			listening.set(event, [...(listening.get(event) ?? []), handle]);
			return () => {};
		},
	}));
});

test('an event that arrives before the first read answers is newer, and wins', async () => {
	const read = Promise.withResolvers<Microphone>();
	await load(read.promise);
	expect(dictation.microphone()).toEqual({ kind: 'idle' });
	say({ kind: 'closing' });
	// The read was asked while the microphone still listened.
	read.resolve(LISTENING);
	await settled();
	expect(dictation.microphone()).toEqual({ kind: 'closing' });
});

test('the microphone is read once at the start, and then is whatever Rust last said', async () => {
	await load(Promise.resolve(LISTENING));
	expect(dictation.microphone()).toEqual(LISTENING);
	say({ kind: 'closing' });
	expect(dictation.microphone()).toEqual({ kind: 'closing' });
});

const FAILURE = {
	name: 'NotStarted',
	message: 'Microphone access is off',
	ended: null,
} as const;

test('a press that made no recording is why the microphone is idle, until dismissed or the next press', () => {
	say({ kind: 'idle', failure: FAILURE });
	expect(dictation.microphone()).toEqual({ kind: 'idle', failure: FAILURE });
	dictation.dismiss();
	expect(dictation.microphone()).toEqual({ kind: 'idle' });

	say({ kind: 'idle', failure: FAILURE });
	// Rust clears it: the next press opens with none.
	say({ kind: 'opening' });
	dictation.dismiss();
	expect(dictation.microphone()).toEqual({ kind: 'opening' });
});

test('a failure from before the window loaded is not said again', async () => {
	await load(Promise.resolve({ kind: 'idle', failure: FAILURE }));
	expect(dictation.microphone()).toEqual({ kind: 'idle' });
});

test('the pill says nothing at load, then each step of a recording as Rust sends it', async () => {
	const watch = await pill();
	// Yesterday's result did not just happen: no event has said it.
	expect(watch.result()).toBeUndefined();

	step('b', TRANSCRIBING);
	expect(watch.result()).toEqual({ id: 'b', note: TRANSCRIBING });
	step('b', COPIED);
	expect(watch.result()).toEqual({ id: 'b', note: COPIED });
	// Its moment passed, or it was clicked.
	watch.retire();
	expect(watch.result()).toBeUndefined();
	// The worker letting go of it is no step, and says nothing again.
	change('b');
	expect(watch.result()).toBeUndefined();
	// Transcribed again, it says so, and a result that reads as the last did is said.
	step('b', TRANSCRIBING);
	step('b', COPIED);
	expect(watch.result()).toEqual({ id: 'b', note: COPIED });
});

test('an earlier recording that finishes later says nothing over a newer one', async () => {
	const watch = await pill();
	step('a', TRANSCRIBING);
	// Recording b stops while a is still with the worker, whose steps for a come after.
	step('b', TRANSCRIBING);
	step('a', COPIED);
	change('a');
	expect(watch.result()).toEqual({ id: 'b', note: TRANSCRIBING });
	step('b', FAILED);
	expect(watch.result()).toEqual({ id: 'b', note: FAILED });
	// Nor does an earlier one transcribed again.
	step('a', TRANSCRIBING);
	expect(watch.result()).toEqual({ id: 'b', note: FAILED });
});

test('the recording showing deleted, nothing takes its place, and an edit is no step', async () => {
	const watch = await pill();
	step('a', COPIED);
	step('b', COPIED);
	// Deleting another recording changes nothing.
	gone('a');
	expect(watch.result()).toEqual({ id: 'b', note: COPIED });
	gone('b');
	expect(watch.result()).toBeUndefined();

	step('c', COPIED);
	watch.retire();
	// An edit to its text, the note an edit gives newer audio that had
	// none, and a retention sweep: none is a step.
	change('c');
	change('d');
	change(null);
	expect(watch.result()).toBeUndefined();
});

test('a new press clears a finished result, and not a recording still being worked on', async () => {
	const watch = await pill();
	step('a', FAILED);
	say({ kind: 'opening' });
	expect(watch.result()).toBeUndefined();
	say({ kind: 'idle', failure: null });
	expect(watch.result()).toBeUndefined();

	// The next recording is cancelled while b is still transcribed: its audio
	// is deleted under an id that never took a step.
	step('b', TRANSCRIBING);
	say({ kind: 'opening' });
	expect(watch.result()).toBeUndefined();
	change('c');
	say({ kind: 'idle', failure: null });
	expect(watch.result()).toEqual({ id: 'b', note: TRANSCRIBING });
	// And one that finished during a press that came to nothing is said after it.
	say({ kind: 'opening' });
	step('b', COPIED);
	say({ kind: 'idle', failure: null });
	expect(watch.result()).toEqual({ id: 'b', note: COPIED });
});

test('a press that made no recording is said before the newest recording, until retired or the next press', async () => {
	const watch = await pill();
	step('a', TRANSCRIBING);
	say({ kind: 'opening' });
	say({ kind: 'idle', failure: FAILURE });
	expect(watch.result()).toEqual(FAILURE);
	// The earlier recording finishing says nothing over it.
	step('a', COPIED);
	expect(watch.result()).toEqual(FAILURE);
	watch.retire();
	expect(watch.result()).toBeUndefined();
	// The same failure again is a new one.
	say({ kind: 'opening' });
	say({ kind: 'idle', failure: { ...FAILURE } });
	expect(watch.result()).toEqual(FAILURE);
});
