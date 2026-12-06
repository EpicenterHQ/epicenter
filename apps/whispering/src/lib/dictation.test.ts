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
	watchNewest as WatchNewest,
} from './dictation.svelte';
import type { Listed, Recording } from './take-result';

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

/** What the page listens for, by event. */
const listening = new Map<string, (event: { payload: unknown }) => void>();
/** Send the page the microphone as Rust would. */
const say = (microphone: Microphone) =>
	listening.get(MICROPHONE)?.({ payload: microphone });

/** What Rust answers a read of the list: the folder as a test last left it. */
let folder: Listed[] = [];
/** Leave the folder holding `recordings`, and say `id` changed, as Rust would. */
async function change(id: string | null, recordings: Listed[]) {
	folder = recordings;
	listening.get(RECORDINGS_CHANGED)?.({ payload: { id } });
	await settled();
}
const listed = (id: string, note: Recording, text = ''): Listed => ({
	id,
	at: null,
	note,
	text,
	audio: true,
});
const TRANSCRIBING: Recording = { status: 'transcribing', durationMs: 1000 };
const COPIED: Recording = { status: 'copied', durationMs: 1000 };

const LISTENING: Microphone = {
	kind: 'listening',
	startedAt: 0,
	level: 0,
	silent: false,
};

let dictation: typeof Dictation;
let watchNewest: typeof WatchNewest;

/** Load the module afresh, as a window that just opened does, with what the first read answers. */
async function load(read: Promise<Microphone>) {
	spyOn(commands, 'microphoneRead').mockReturnValue(
		read as ReturnType<typeof commands.microphoneRead>,
	);
	delete require.cache[require.resolve('./dictation.svelte.ts')];
	({ dictation, watchNewest } = await import('./dictation.svelte'));
	await settled();
}

/** The pill's watch over a folder that holds `recordings` as its window loads. */
async function watching(recordings: Listed[]) {
	folder = recordings;
	const watch = watchNewest();
	await settled();
	return watch;
}

beforeAll(() => {
	spyOn(commands, 'recordingsList').mockImplementation(async () => ({
		data: folder,
		error: null,
	}));
	mock.module('@tauri-apps/api/event', () => ({
		listen: async (
			event: string,
			handle: (event: { payload: unknown }) => void,
		) => {
			listening.set(event, handle);
			return () => {};
		},
	}));
});

test('an event that arrives before the first read answers is newer, and wins', async () => {
	const read = Promise.withResolvers<Microphone>();
	await load(read.promise);
	expect(dictation.take()).toEqual({ kind: 'idle' });
	say({ kind: 'closing' });
	// The read was asked while the microphone still listened.
	read.resolve(LISTENING);
	await settled();
	expect(dictation.take()).toEqual({ kind: 'closing' });
});

test('the microphone is read once at the start, and then is whatever Rust last said', async () => {
	await load(Promise.resolve(LISTENING));
	expect(dictation.take()).toEqual(LISTENING);
	say({ kind: 'closing' });
	expect(dictation.take()).toEqual({ kind: 'closing' });
});

const FAILURE = {
	name: 'NotStarted',
	message: 'Microphone access is off',
	ended: null,
} as const;

test('a press that made no recording is why the microphone is idle, until dismissed or the next take', () => {
	say({ kind: 'idle', failure: FAILURE });
	expect(dictation.take()).toEqual({ kind: 'idle', failure: FAILURE });
	dictation.dismiss();
	expect(dictation.take()).toEqual({ kind: 'idle' });

	say({ kind: 'idle', failure: FAILURE });
	// Rust clears it: the next take opens with none.
	say({ kind: 'opening' });
	dictation.dismiss();
	expect(dictation.take()).toEqual({ kind: 'opening' });
});

test('a failure from before the window loaded is not said again', async () => {
	await load(Promise.resolve({ kind: 'idle', failure: FAILURE }));
	expect(dictation.take()).toEqual({ kind: 'idle' });
});

test('the newest recording is answered once its note changes, and never at load', async () => {
	const watch = await watching([listed('a', COPIED)]);
	// Yesterday's result did not just happen.
	expect(watch.newest()).toBeUndefined();
	expect(watch.reading()).toBe(false);

	const changing = change('b', [
		listed('a', COPIED),
		listed('b', TRANSCRIBING),
	]);
	expect(watch.reading()).toBe(true);
	await changing;
	expect(watch.newest()?.note).toEqual(TRANSCRIBING);
	await change('b', [listed('a', COPIED), listed('b', COPIED, 'hello')]);
	expect(watch.newest()).toEqual(listed('b', COPIED, 'hello'));
	// Transcribed again, it says so, as does any change to its note.
	await change('b', [listed('a', COPIED), listed('b', TRANSCRIBING, 'hello')]);
	expect(watch.newest()?.note).toEqual(TRANSCRIBING);
});

test('an earlier recording that finishes later is never answered over a newer one', async () => {
	const watch = await watching([listed('a', TRANSCRIBING)]);
	const both = (a: Recording, b: Recording) => [listed('a', a), listed('b', b)];
	await change('b', both(TRANSCRIBING, TRANSCRIBING));
	await change('a', both(COPIED, TRANSCRIBING));
	expect(watch.newest()).toEqual(listed('b', TRANSCRIBING));

	// Nor is one transcribed again while the newest has nothing new to say.
	const idle = await watching(both(COPIED, COPIED));
	await change('a', both(TRANSCRIBING, COPIED));
	expect(idle.newest()).toBeUndefined();
});

test('the newest recording deleted, the one before it does not take its place', async () => {
	const watch = await watching([]);
	await change('a', [listed('a', COPIED)]);
	await change('b', [listed('a', COPIED), listed('b', COPIED)]);
	await change('b', [listed('a', COPIED)]);
	expect(watch.newest()).toBeUndefined();
	// A cancelled take's audio is deleted under an id that was never listed.
	await change('a', [listed('a', TRANSCRIBING)]);
	await change('c', [listed('a', TRANSCRIBING)]);
	expect(watch.newest()).toEqual(listed('a', TRANSCRIBING));
	// A retention sweep names no recording.
	await change(null, [listed('a', TRANSCRIBING)]);
	expect(watch.newest()).toEqual(listed('a', TRANSCRIBING));
});

test("an edit to the newest recording's text is nothing new", async () => {
	const watch = await watching([listed('a', COPIED, 'helo')]);
	await change('a', [listed('a', COPIED, 'hello')]);
	expect(watch.newest()).toBeUndefined();
	// Audio with no note has nothing to say.
	await change('b', [
		listed('a', COPIED),
		{ ...listed('b', COPIED), note: null },
	]);
	expect(watch.newest()).toBeUndefined();
});
