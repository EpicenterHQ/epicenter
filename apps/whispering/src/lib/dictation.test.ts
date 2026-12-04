/**
 * The microphone's rules, which stay in the page until Rust holds the
 * microphone: a press while it opens or closes leaves it alone, a hold let
 * go too soon is thrown away, and a stopped take is handed to the worker by
 * its id. What the worker does with it is tested in Rust (`worker.rs`).
 */
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	expect,
	mock,
	setSystemTime,
	spyOn,
	test,
} from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';
import type { dictation as Dictation } from './dictation.svelte';
import { commands } from './platform/bindings.gen.ts';
import { HEARD, recorder } from './platform/recorder.ts';
import { DEFAULTS } from './platform/settings.ts';

// Bun 1.4.3 leaves module mocks in place after this file.
const originalRecorder = recorder;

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

/** A promise and the function that settles it. */
function later() {
	let settle!: () => void;
	const promise = new Promise<void>((done) => {
		settle = done;
	});
	return { promise, settle };
}

/** Let every pending promise callback run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

let activeId: string;
let opening: Promise<void> | undefined;
let closing: Promise<void> | undefined;

const testRecorder = {
	start: mock(async (id: string) => {
		activeId = id;
		await opening;
		return Ok(null);
	}),
	stop: async () => {
		const id = activeId;
		await closing;
		return Ok({ id, durationMs: 1000 });
	},
} satisfies Pick<typeof recorder, 'start' | 'stop'>;

/** The ids handed to the worker, and those deleted. */
const handed: string[] = [];
const deleted: string[] = [];
/** Why the worker refuses the next hand-over, as when the note cannot be written. */
let refused: string | undefined;

let dictation: typeof Dictation;

beforeAll(async () => {
	spyOn(commands, 'settingsRead').mockResolvedValue({
		data: DEFAULTS,
		error: null,
	});
	spyOn(commands, 'recordingFinish').mockImplementation(async (id) => {
		if (refused) return { data: null, error: refused };
		handed.push(id);
		return { data: null, error: null };
	});
	spyOn(commands, 'recordingDelete').mockImplementation(async (id) => {
		deleted.push(id);
		return { data: null, error: null };
	});
	mock.module('./platform/recorder.ts', () => ({
		HEARD,
		recorder: { ...originalRecorder, ...testRecorder },
	}));
	({ dictation } = await import('./dictation.svelte'));
});

afterAll(() => {
	mock.restore();
	mock.module('./platform/recorder.ts', () => ({
		HEARD,
		recorder: originalRecorder,
	}));
});

beforeEach(() => {
	opening = undefined;
	closing = undefined;
	refused = undefined;
	testRecorder.start.mockClear();
	handed.length = 0;
	deleted.length = 0;
});

afterEach(async () => {
	await dictation.cancel();
	await settled();
});

test('toggle and hold leave the microphone alone while a take is stopping', async () => {
	expect(expectOk(await dictation.toggle())).toEqual({ recording: true });

	const closed = later();
	closing = closed.promise;
	const stopping = dictation.toggle();
	try {
		expect(dictation.take()).toEqual({ kind: 'stopping' });
		expect(expectOk(await dictation.toggle())).toEqual({ recording: false });
		expect(dictation.hold(true)).toBeUndefined();
		expect(dictation.hold(false)).toBeUndefined();
		expect(testRecorder.start).toHaveBeenCalledTimes(1);
	} finally {
		closed.settle();
		await stopping;
	}
	expect(expectOk(await stopping)).toEqual({ recording: false, id: activeId });
	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(handed).toEqual([activeId]);
});

test('releasing a hold before the microphone opens leaves it idle and discards the take', async () => {
	const opened = later();
	opening = opened.promise;
	const starting = dictation.hold(true);
	try {
		await settled();
		expect(testRecorder.start).toHaveBeenCalledTimes(1);
		expect(dictation.take()).toEqual({ kind: 'starting' });
		dictation.hold(false);
	} finally {
		opened.settle();
		await starting;
	}

	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(deleted).toEqual([activeId]);
	expect(handed).toEqual([]);
});

test('releasing a hold after 299 ms discards the take', async () => {
	const now = Date.now();
	setSystemTime(now);
	try {
		await dictation.hold(true);
		expect(dictation.take()).toMatchObject({
			kind: 'recording',
			trigger: 'hold',
		});
		setSystemTime(now + 299);
		await dictation.hold(false);
	} finally {
		setSystemTime();
	}

	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(deleted).toEqual([activeId]);
	expect(handed).toEqual([]);
});

test('releasing a hold after 301 ms hands the take to the worker', async () => {
	const now = Date.now();
	setSystemTime(now);
	try {
		await dictation.hold(true);
		setSystemTime(now + 301);
		await dictation.hold(false);
	} finally {
		setSystemTime();
	}

	expect(handed).toEqual([activeId]);
	expect(deleted).toEqual([]);
	expect(dictation.latest()).toEqual({ id: activeId });
});

test('cancelling a recording discards the take and hands nothing over', async () => {
	expect(expectOk(await dictation.toggle())).toEqual({ recording: true });
	expectOk(await dictation.cancel());

	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(deleted).toEqual([activeId]);
	expect(handed).toEqual([]);
});

test('a take the worker cannot take is the latest failure, until the next take starts', async () => {
	expectOk(await dictation.toggle());
	refused = 'recordings/x.md could not be written: No space left on device';
	const { error } = await dictation.toggle();

	expect(error?.name).toBe('RecordingNotSaved');
	expect(dictation.latest()).toMatchObject({
		failure: { name: 'RecordingNotSaved' },
	});

	refused = undefined;
	expectOk(await dictation.toggle());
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
