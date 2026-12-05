/**
 * What a window keeps of dictation: the microphone and the latest outcome,
 * each as Rust last said it. The microphone's own rules are tested in Rust
 * (`microphone.rs`), and what the worker does and says in `worker.rs`.
 */
import { beforeAll, expect, mock, spyOn, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import type { dictation as Dictation } from './dictation.svelte';
import {
	commands,
	MICROPHONE,
	type Microphone,
	OUTCOME,
} from './platform/bindings.gen.ts';
import type { Outcome } from './take-result';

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

/** Send the page what the latest press came to, as Rust would, once. */
const come = (outcome: Outcome | null) =>
	listening.get(OUTCOME)?.({ payload: outcome });

const LISTENING: Microphone = {
	kind: 'listening',
	startedAt: 0,
	trigger: 'toggle',
	level: 0,
	silent: false,
};

let dictation: typeof Dictation;

/** Load the module afresh, as a window that just opened does, with what the first read answers. */
async function load(read: Promise<Microphone>) {
	spyOn(commands, 'microphoneRead').mockReturnValue(read);
	delete require.cache[require.resolve('./dictation.svelte.ts')];
	({ dictation } = await import('./dictation.svelte'));
	await settled();
}

beforeAll(() => {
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

test('the outcome is whatever Rust last said, and null is none', () => {
	const transcribing = {
		kind: 'recording',
		id: 'a',
		recording: { status: 'transcribing', durationMs: 1000 },
	} as const;
	come(transcribing);
	expect(dictation.outcome()).toEqual(transcribing);
	// The microphone's changes leave it alone: Rust says when it is over.
	say({ kind: 'opening' });
	say({ kind: 'idle' });
	expect(dictation.outcome()).toEqual(transcribing);
	// A new take began, or the recording was deleted.
	come(null);
	expect(dictation.outcome()).toBeUndefined();
});

test('a dismissal clears a failure, and leaves a recording showing', () => {
	const failed = {
		kind: 'failed',
		failure: {
			name: 'NotStarted',
			message: 'Microphone access is off',
			ended: null,
		},
	} as const;
	come(failed);
	expect(dictation.outcome()).toEqual(failed);
	dictation.dismiss();
	expect(dictation.outcome()).toBeUndefined();

	const copied = {
		kind: 'recording',
		id: 'a',
		recording: { status: 'copied', durationMs: 1000 },
	} as const;
	come(copied);
	dictation.dismiss();
	expect(dictation.outcome()).toEqual(copied);
});
