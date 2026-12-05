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

beforeAll(async () => {
	mock.module('@tauri-apps/api/event', () => ({
		listen: async (
			event: string,
			handle: (event: { payload: unknown }) => void,
		) => {
			listening.set(event, handle);
			return () => {};
		},
	}));
	spyOn(commands, 'microphoneRead').mockResolvedValue(LISTENING);
	({ dictation } = await import('./dictation.svelte'));
	await settled();
});

test('the microphone is read once at the start, and then is whatever Rust last said', () => {
	expect(dictation.take()).toEqual(LISTENING);
	say({ kind: 'closing' });
	expect(dictation.take()).toEqual({ kind: 'closing' });
});

test('the latest recording is the outcome at each step, through the next press', () => {
	const transcribing = {
		kind: 'recording',
		id: 'a',
		recording: { status: 'transcribing', durationMs: 1000 },
	} as const;
	come(transcribing);
	expect(dictation.outcome()).toEqual(transcribing);
	const copied = {
		kind: 'recording',
		id: 'a',
		recording: { status: 'copied', durationMs: 1000 },
	} as const;
	come(copied);
	say({ kind: 'opening' });
	say(LISTENING);
	say({ kind: 'idle' });
	expect(dictation.outcome()).toEqual(copied);
	// Deleted: Rust says nothing is left to say.
	come(null);
	expect(dictation.outcome()).toBeUndefined();
});

test('a press that made no recording is the outcome until the next press or a dismissal', () => {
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
	say({ kind: 'opening' });
	expect(dictation.outcome()).toBeUndefined();

	come(failed);
	dictation.dismiss();
	expect(dictation.outcome()).toBeUndefined();
});

test('transcribing again asks Rust and keeps nothing: the outcome says what it came to', () => {
	const transcribe = spyOn(commands, 'recordingTranscribe').mockResolvedValue();
	dictation.transcribe('a');
	expect(transcribe).toHaveBeenCalledWith('a');
	expect(dictation.outcome()).toBeUndefined();
});
