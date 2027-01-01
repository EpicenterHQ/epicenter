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
	LIVE_PREVIEW,
	MICROPHONE,
	type Microphone,
	RECORDINGS_CHANGED,
	UNSAVED_RESOLVED,
} from './bindings.gen.ts';
import type { Step_Serialize as Recording } from './bindings.gen.ts';
import type {
	dictation as Dictation,
	watchPill as WatchPill,
} from './dictation.svelte';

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

/** Say the recording `id` is now `note`: a step of a recording or a retry, under way or ended. */
const step = (id: string, note: Recording) =>
	send(RECORDINGS_CHANGED, { id, note, unsaved: false });
/** Say the folders changed with no step: an edit, a delete or a sweep. */
const change = () => send(RECORDINGS_CHANGED, null);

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
	id: 'recording-a',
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

beforeAll(async () => {
	await mock.module('@tauri-apps/api/event', () => ({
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

const FAILURE = {
	name: 'NotStarted',
	message: 'Microphone access is off',
	ended: null,
} as const;

for (const [first, then] of [
	[LISTENING, LISTENING],
	// A failure from before the window loaded is not said again.
	[{ kind: 'idle', failure: FAILURE }, { kind: 'idle' }],
] as const) {
	test(`the microphone is read once at the start (${first.kind}), and then is whatever Rust last said`, async () => {
		await load(Promise.resolve(first));
		expect(dictation.microphone()).toEqual(then);
		say({ kind: 'closing' });
		expect(dictation.microphone()).toEqual({ kind: 'closing' });
	});
}

test('a press that made no recording is why the microphone is idle, until dismissed or the next press', async () => {
	await load(Promise.resolve({ kind: 'idle', failure: null }));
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

test('the pill says nothing at load, then each step of a recording as Rust sends it', async () => {
	const watch = await pill();
	// Yesterday's result did not just happen: no event has said it.
	expect(watch.result()).toBeUndefined();

	step('b', TRANSCRIBING);
	expect(watch.result()).toEqual({
		unsaved: false,
		id: 'b',
		note: TRANSCRIBING,
	});
	step('b', COPIED);
	expect(watch.result()).toEqual({ unsaved: false, id: 'b', note: COPIED });
	// A change with no step (an edit, a delete, a sweep) moves nothing: even
	// deleting the recording showing leaves it until its moment passes.
	change();
	expect(watch.result()).toEqual({ unsaved: false, id: 'b', note: COPIED });
	// Its moment passed, or it was clicked.
	watch.retire();
	expect(watch.result()).toBeUndefined();
	// Nor does a change bring back a result that had its moment.
	change();
	expect(watch.result()).toBeUndefined();
	// Transcribed again, it says so, and a result that reads as the last did is said.
	step('b', TRANSCRIBING);
	step('b', COPIED);
	expect(watch.result()).toEqual({ unsaved: false, id: 'b', note: COPIED });
});

test('an earlier recording that finishes later says nothing over a newer one', async () => {
	const watch = await pill();
	step('a', TRANSCRIBING);
	// Recording b stops while a is still with the worker, whose steps for a come after.
	step('b', TRANSCRIBING);
	step('a', COPIED);
	expect(watch.result()).toEqual({
		unsaved: false,
		id: 'b',
		note: TRANSCRIBING,
	});
	step('b', FAILED);
	expect(watch.result()).toEqual({ unsaved: false, id: 'b', note: FAILED });
	// Nor does an earlier one transcribed again.
	step('a', TRANSCRIBING);
	expect(watch.result()).toEqual({ unsaved: false, id: 'b', note: FAILED });
});

test('a new press clears a finished result, and not a recording still being worked on', async () => {
	const watch = await pill();
	step('a', FAILED);
	say({ kind: 'opening' });
	expect(watch.result()).toBeUndefined();
	say({ kind: 'idle', failure: null });
	expect(watch.result()).toBeUndefined();

	// The next recording is cancelled while b is still transcribed: nothing
	// is said of it.
	step('b', TRANSCRIBING);
	say({ kind: 'opening' });
	expect(watch.result()).toBeUndefined();
	say({ kind: 'idle', failure: null });
	expect(watch.result()).toEqual({
		unsaved: false,
		id: 'b',
		note: TRANSCRIBING,
	});
	// And one that finished during a press that came to nothing is said after it.
	say({ kind: 'opening' });
	step('b', COPIED);
	say({ kind: 'idle', failure: null });
	expect(watch.result()).toEqual({ unsaved: false, id: 'b', note: COPIED });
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

test('the pill replaces tentative words and ignores late previews from another take', async () => {
	const watch = await pill();
	say(LISTENING);
	const first = { id: LISTENING.id, committed: 'A ', tentative: 'new' };
	send(LIVE_PREVIEW, first);
	say({ ...LISTENING, level: 0.5 });
	expect(watch.preview()).toEqual(first);
	send(LIVE_PREVIEW, { ...first, tentative: 'note' });
	expect(watch.preview()?.tentative).toBe('note');
	say({ kind: 'closing' });
	send(LIVE_PREVIEW, first);
	expect(watch.preview()).toBeUndefined();
	say({ ...LISTENING, id: 'b' });
	const next = { id: 'b', committed: '', tentative: 'Hello' };
	send(LIVE_PREVIEW, next);
	send(LIVE_PREVIEW, first);
	expect(watch.preview()).toEqual(next);
	send(LIVE_PREVIEW, { id: 'b', committed: '', tentative: '' });
	expect(watch.preview()).toBeUndefined();
	expect(watch.result()).toBeUndefined();
});

test('a copied transcript can still need recovery', async () => {
	const watch = await pill();
	const pending = { id: 'a', note: COPIED, unsaved: true };
	send(RECORDINGS_CHANGED, pending);
	expect(watch.result()).toEqual(pending);
	send(UNSAVED_RESOLVED, 'b');
	expect(watch.result()).toEqual(pending);
	send(UNSAVED_RESOLVED, 'a');
	expect(watch.result()).toBeUndefined();
});
