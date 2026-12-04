/**
 * What the page keeps of dictation: the microphone as Rust last said it,
 * and which press was the latest. The microphone's own rules are tested in
 * Rust (`microphone.rs`), and what the worker does in `worker.rs`.
 */
import { beforeAll, expect, mock, spyOn, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import type { dictation as Dictation } from './dictation.svelte';
import {
	commands,
	MICROPHONE,
	MICROPHONE_OUTCOME,
	type Microphone,
	type PressOutcome,
} from './platform/bindings.gen.ts';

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

/** Send the page what a press came to, as Rust would, once. */
const come = (outcome: PressOutcome) =>
	listening.get(MICROPHONE_OUTCOME)?.({ payload: outcome });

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

test('a recording handed over is the latest, through the next one', () => {
	come({ kind: 'recorded', id: 'a' });
	expect(dictation.latest()).toEqual({ id: 'a' });
	say({ kind: 'opening' });
	say(LISTENING);
	say({ kind: 'idle' });
	expect(dictation.latest()).toEqual({ id: 'a' });
});

test('a press that made no recording is the latest failure, until the next press or a dismissal', () => {
	const failure = {
		name: 'NotStarted',
		message: 'Microphone access is off',
		ended: null,
	} as const;
	come({ kind: 'failed', failure });
	expect(dictation.latest()).toEqual({ failure });
	say({ kind: 'opening' });
	expect(dictation.latest()).toBeUndefined();

	come({ kind: 'failed', failure });
	dictation.dismiss();
	expect(dictation.latest()).toBeUndefined();
});

test('a retry that made no new text is the latest result, for the pill alone', async () => {
	const failed = {
		status: 'failed',
		durationMs: 1000,
		problem: 'NotTranscribed',
		reason: 'The server answered 500',
	} as const;
	const transcribe = spyOn(commands, 'recordingTranscribe').mockResolvedValue({
		data: failed,
		error: null,
	});
	dictation.transcribe('a');
	expect(dictation.latest()).toEqual({ id: 'a' });
	await settled();
	expect(dictation.latest()).toEqual({ id: 'a', tried: failed });

	// A try whose result the note says is the note's to show.
	transcribe.mockResolvedValue({ data: null, error: null });
	dictation.transcribe('b');
	await settled();
	expect(dictation.latest()).toEqual({ id: 'b' });

	transcribe.mockResolvedValue({
		data: null,
		error: 'This recording has no audio to transcribe.',
	});
	dictation.transcribe('c');
	await settled();
	expect(dictation.latest()).toMatchObject({
		failure: {
			name: 'RecordingNotTranscribed',
			message: 'This recording has no audio to transcribe.',
		},
	});
});

test('a second press of Transcribe before the first answers asks the worker once', async () => {
	const answered = later();
	const transcribe = spyOn(commands, 'recordingTranscribe');
	transcribe.mockClear();
	transcribe.mockImplementation(async () => {
		await answered.promise;
		return { data: null, error: null };
	});
	dictation.transcribe('c');
	dictation.transcribe('c');
	expect(transcribe).toHaveBeenCalledTimes(1);
	answered.settle();
	await settled();
	expect(dictation.latest()).toEqual({ id: 'c' });

	// Once it has answered, a press is a new try.
	dictation.transcribe('c');
	expect(transcribe).toHaveBeenCalledTimes(2);
	await settled();
});

test('a retry the worker refuses is the latest failure', async () => {
	spyOn(commands, 'recordingTranscribe').mockResolvedValue({
		data: null,
		error: 'This recording has no audio to transcribe.',
	});
	dictation.transcribe('d');
	await settled();
	expect(dictation.latest()).toMatchObject({
		failure: {
			name: 'RecordingNotTranscribed',
			message: 'This recording has no audio to transcribe.',
		},
	});
});

test('stopping a take with toggle answers the id of the recording it made', async () => {
	expect(expectOk(await dictation.toggle())).toEqual({ recording: true });
	expect(expectOk(await dictation.toggle())).toEqual({
		recording: false,
		id: activeId,
	});
	expect(handed).toEqual([activeId]);
});
