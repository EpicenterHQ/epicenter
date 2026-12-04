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
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';
import type { dictation as Dictation } from './dictation.svelte';
import { commands } from './platform/bindings.gen.ts';
import {
	DEFAULT_CLEANUP_PROMPT,
	cleanup as desktopCleanup,
} from './platform/cleanup.ts';
import { copyText } from './platform/clipboard.ts';
import { files as desktopFiles } from './platform/files.ts';
import { local } from './platform/local.ts';
import { notes as desktopNotes, type Note } from './platform/notes.ts';
import { HEARD, recorder } from './platform/recorder.ts';
import { DEFAULTS } from './platform/settings.ts';

// Bun 1.4.3 changes live bindings and leaves module mocks in place after this file.
const originals = {
	cleanup: desktopCleanup,
	copyText,
	files: desktopFiles,
	local,
	notes: desktopNotes,
	recorder,
};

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

/** A promise and the functions that settle it. */
function later<T>() {
	let settle!: (value: T) => void;
	let fail!: (thrown: Error) => void;
	const promise = new Promise<T>((done, reject) => {
		settle = done;
		fail = reject;
	});
	return { promise, settle, fail };
}

/** Let every pending promise callback run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

/** Whether the next writes fail. */
let diskFull = false;

const stored = new Map<string, string>();

const files = {
	list: async (dir: string) =>
		Ok(
			[...stored.keys()]
				.filter((path) => path.startsWith(`${dir}/`))
				.map((path) => path.slice(dir.length + 1)),
		),
	readMany: async (paths: readonly string[]) =>
		Ok(
			new Map(
				paths.flatMap((path) => {
					const text = stored.get(path);
					return text === undefined ? [] : [[path, text] as const];
				}),
			),
		),
	write: async (path: string, contents: string) => {
		if (diskFull)
			return Err({ name: 'WriteFailed', message: 'The disk is full' });
		stored.set(path, contents);
		return Ok(undefined);
	},
	remove: async (path: string) => {
		stored.delete(path);
		return Ok(undefined);
	},
	url: async (path: string) => Ok(path),
	size: async () => Ok(0),
};

/** Rust's note reader and writer, over the same files: a note is kept as its JSON. */
const notes = {
	read: async (ids: readonly string[]) => ({
		data: ids.flatMap((id) => {
			const note = stored.get(`recordings/${id}.md`);
			return note === undefined ? [] : [JSON.parse(note) as Note];
		}),
		error: null,
	}),
	write: async (note: Note) => {
		if (diskFull) return { data: null, error: 'The disk is full' };
		stored.set(`recordings/${note.id}.md`, JSON.stringify(note));
		return { data: null, error: null };
	},
} satisfies typeof desktopNotes;

/** The note of the recording `id`, as the files hold it. */
const noteOf = (id: string): Note | undefined =>
	JSON.parse(stored.get(`recordings/${id}.md`) ?? 'null') ?? undefined;

type StartOptions = Parameters<typeof recorder.start>[1];

let activeId: string;
let onEnded: StartOptions['onEnded'];
let opening: Promise<void> | undefined;
let closing: Promise<void> | undefined;
const heard = new Map<string, ReturnType<typeof later<string>>>();
const copied: string[] = [];

/** Rust's cleanup: skipped, as with cleanup off, unless a test sets it. */
const skipped: typeof desktopCleanup.clean = async () => ({
	outcome: 'skipped',
});
let clean = skipped;

const testRecorder = {
	start: mock(async (id: string, options: StartOptions) => {
		activeId = id;
		onEnded = options.onEnded;
		await opening;
		return Ok(null);
	}),
	stop: async () => {
		const id = activeId;
		await closing;
		stored.set(`recordings/${id}.webm`, 'audio');
		return Ok({ id, durationMs: 1000 });
	},
} satisfies Pick<typeof recorder, 'start' | 'stop'>;

let dictation: typeof Dictation;

beforeAll(async () => {
	mock.module('./platform/files.ts', () => ({
		files: { ...originals.files, ...files },
	}));
	mock.module('./platform/notes.ts', () => ({ notes }));
	// Rust's settings: cleanup on, and a model on this computer to transcribe.
	spyOn(commands, 'settingsRead').mockResolvedValue({
		data: { ...DEFAULTS, 'cleanup.enabled': true },
		error: null,
	});
	spyOn(commands, 'settingsTranscriber').mockResolvedValue({
		data: { kind: 'local', model: 'test-model' },
		error: null,
	});
	mock.module('./platform/recorder.ts', () => ({
		HEARD,
		recorder: { ...originals.recorder, ...testRecorder },
	}));
	mock.module('./platform/local.ts', () => ({
		local: {
			...originals.local,
			transcribe: async (source: { kind: string; id: string }) => {
				const text = later<string>();
				heard.set(source.id, text);
				const said = await text.promise;
				return Ok({ original: said, text: said });
			},
		},
	}));
	mock.module('./platform/cleanup.ts', () => ({
		DEFAULT_CLEANUP_PROMPT,
		cleanup: {
			clean: (...asked: Parameters<typeof desktopCleanup.clean>) =>
				clean(...asked),
		},
	}));
	mock.module('./platform/clipboard.ts', () => ({
		copyText: async (text: string) => {
			copied.push(text);
			return Ok(undefined);
		},
	}));
	({ dictation } = await import('./dictation.svelte'));
});

afterAll(() => {
	mock.module('./platform/cleanup.ts', () => ({
		DEFAULT_CLEANUP_PROMPT,
		cleanup: originals.cleanup,
	}));
	mock.module('./platform/clipboard.ts', () => ({
		copyText: originals.copyText,
	}));
	mock.module('./platform/files.ts', () => ({ files: originals.files }));
	mock.module('./platform/local.ts', () => ({ local: originals.local }));
	mock.module('./platform/notes.ts', () => ({ notes: originals.notes }));
	mock.restore();
	mock.module('./platform/recorder.ts', () => ({
		HEARD,
		recorder: originals.recorder,
	}));
});

beforeEach(() => {
	opening = undefined;
	closing = undefined;
	diskFull = false;
	clean = skipped;
	testRecorder.start.mockClear();
	copied.length = 0;
});

afterEach(async () => {
	await dictation.cancel();
	for (const text of heard.values()) text.settle('');
	heard.clear();
	await settled();
});

test('toggle and hold leave the microphone alone while a take is stopping', async () => {
	expect(expectOk(await dictation.toggle())).toEqual({ recording: true });

	const closed = later<void>();
	closing = closed.promise;
	const stopping = dictation.toggle();
	try {
		expect(dictation.take()).toEqual({ kind: 'stopping' });
		expect(expectOk(await dictation.toggle())).toEqual({ recording: false });
		expect(dictation.hold(true)).toBeUndefined();
		expect(dictation.hold(false)).toBeUndefined();
		expect(testRecorder.start).toHaveBeenCalledTimes(1);
	} finally {
		closed.settle(undefined);
		await stopping;
	}
	expect(expectOk(await stopping)).toEqual({ recording: false, id: activeId });
	expect(dictation.take()).toEqual({ kind: 'idle' });
});

test('releasing a hold before the microphone opens leaves it idle and discards the take', async () => {
	const opened = later<void>();
	opening = opened.promise;
	const starting = dictation.hold(true);
	try {
		await settled();
		expect(testRecorder.start).toHaveBeenCalledTimes(1);
		expect(dictation.take()).toEqual({ kind: 'starting' });
		dictation.hold(false);
	} finally {
		opened.settle(undefined);
		await starting;
	}

	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(stored.has(`recordings/${activeId}.webm`)).toBe(false);
	expect(stored.has(`recordings/${activeId}.md`)).toBe(false);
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
	expect(stored.has(`recordings/${activeId}.webm`)).toBe(false);
	expect(stored.has(`recordings/${activeId}.md`)).toBe(false);
});

test('releasing a hold after 301 ms keeps, transcribes, and delivers the take', async () => {
	const now = Date.now();
	setSystemTime(now);
	try {
		await dictation.hold(true);
		setSystemTime(now + 301);
		await dictation.hold(false);
	} finally {
		setSystemTime();
	}
	const id = activeId;
	await settled();

	heard.get(id)?.settle('held long enough');
	await settled();
	expect(stored.has(`recordings/${id}.webm`)).toBe(true);
	expect(stored.get(`recordings/${id}.md`)).toContain('held long enough');
	expect(copied).toEqual(['held long enough']);
});

test('cancelling a recording discards the take and delivers nothing', async () => {
	expect(expectOk(await dictation.toggle())).toEqual({ recording: true });
	const id = activeId;
	expectOk(await dictation.cancel());
	await settled();
	heard.get(id)?.settle('cancelled take');
	await settled();

	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(stored.has(`recordings/${id}.webm`)).toBe(false);
	expect(stored.has(`recordings/${id}.md`)).toBe(false);
	expect(copied).toEqual([]);
});

test('a take transcribed first waits for the earlier take to reach the clipboard', async () => {
	expectOk(await dictation.toggle());
	const first = activeId;
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const second = activeId;
	expectOk(await dictation.toggle());
	await settled();

	heard.get(second)?.settle('second');
	await settled();
	expect(stored.get(`recordings/${second}.md`)).toContain('second');
	expect(copied).toEqual([]);

	heard.get(first)?.settle('first');
	await settled();
	expect(copied).toEqual(['first', 'second']);
});

test('an interrupted recording keeps the take, and its result says why it ended', async () => {
	expectOk(await dictation.toggle());
	const id = activeId;
	onEnded('deviceDisconnected');
	await settled();

	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect(dictation.result(id)).toEqual({
		status: 'transcribing',
		durationMs: 1000,
	});
	heard.get(id)?.settle('what was recorded');
	await settled();
	expect(copied).toEqual(['what was recorded']);
	const recording = {
		status: 'copied',
		durationMs: 1000,
		problem: 'MicrophoneDisconnected',
	} as const;
	expect(dictation.result(id)).toEqual(recording);
	expect(noteOf(id)).toEqual({ id, recording, text: 'what was recorded' });
	expect(dictation.outcome()).toEqual({ id, recording });
});

test("a take with no speech is kept, as the outcome, its recording's result and its note", async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	heard.get(id)?.settle('');
	await settled();

	const recording = {
		status: 'kept',
		durationMs: 1000,
		problem: 'NoSpeech',
	} as const;
	expect(dictation.result(id)).toEqual(recording);
	expect(dictation.outcome()).toEqual({ id, recording });
	expect(noteOf(id)).toEqual({ id, recording, text: '' });
	expect(copied).toEqual([]);
});

test("an earlier take that lands later does not cover a newer take's failure", async () => {
	expectOk(await dictation.toggle());
	const first = activeId;
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const second = activeId;
	expectOk(await dictation.toggle());
	await settled();

	// The second take fails while the first is still with the model.
	heard.get(second)?.settle('');
	await settled();
	expect(dictation.outcome()).toMatchObject({
		id: second,
		recording: { status: 'kept', problem: 'NoSpeech' },
	});

	heard.get(first)?.settle('first');
	await settled();
	expect(copied).toEqual(['first']);
	expect(dictation.result(first)).toMatchObject({ status: 'copied' });
	expect(dictation.outcome()).toMatchObject({
		id: second,
		recording: { status: 'kept', problem: 'NoSpeech' },
	});
});

test('a take whose note cannot be written fails as an outcome with no recording', async () => {
	expectOk(await dictation.toggle());
	diskFull = true;
	const { error } = await dictation.toggle();
	const id = activeId;

	expect(error?.name).toBe('RecordingNotSaved');
	expect(dictation.outcome()).toMatchObject({
		failure: { name: 'RecordingNotSaved' },
	});
	expect(dictation.outcome()?.id).toBeUndefined();
	expect(dictation.result(id)).toBeUndefined();

	// It stays until the next take starts.
	diskFull = false;
	expectOk(await dictation.toggle());
	expect(dictation.outcome()).toBeUndefined();
});

test("a person's own edit clears what became of the take", async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	heard.get(id)?.settle('');
	await settled();
	expect(dictation.result(id)).toMatchObject({ status: 'kept' });

	dictation.forget(id);
	expect(dictation.result(id)).toBeUndefined();
	expect(dictation.outcome()).toBeUndefined();
});

test('a take whose step throws is settled as failed, with what was thrown', async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	expect(dictation.result(id)).toMatchObject({ status: 'transcribing' });
	expect(noteOf(id)?.recording).toEqual({
		status: 'transcribing',
		durationMs: 1000,
	});

	heard.get(id)?.fail(new Error('The model crashed'));
	await settled();
	const recording = {
		status: 'failed',
		durationMs: 1000,
		problem: 'NotTranscribed',
		reason: 'The model crashed',
	} as const;
	expect(dictation.result(id)).toEqual(recording);
	expect(noteOf(id)).toEqual({ id, recording, text: '' });
	expect(dictation.outcome()).toEqual({ id, recording });
	expect(copied).toEqual([]);
});

test('a take whose step throws after its recording is deleted says nothing', async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();

	dictation.forget(id);
	heard.get(id)?.fail(new Error('The model crashed'));
	await settled();
	expect(dictation.result(id)).toBeUndefined();
	expect(dictation.outcome()).toBeUndefined();
});

test('a take still transcribing keeps showing while the next one records', async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const first = activeId;
	await settled();
	const transcribing = { status: 'transcribing', durationMs: 1000 } as const;
	expect(dictation.result(first)).toEqual(transcribing);

	// Starting the next take leaves the last one's result, and it is still the latest.
	expectOk(await dictation.toggle());
	expect(dictation.take()).toMatchObject({ kind: 'recording' });
	expect(dictation.result(first)).toEqual(transcribing);
	expect(dictation.outcome()).toEqual({ id: first, recording: transcribing });

	// The next take becomes the latest once it is saved, not before.
	expectOk(await dictation.toggle());
	await settled();
	expect(activeId).not.toBe(first);
	expect(dictation.outcome()).toEqual({
		id: activeId,
		recording: transcribing,
	});
});

test('how a take ended stays on its recording, and leaves the pill when the next take starts', async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	heard.get(id)?.settle('');
	await settled();
	expect(dictation.outcome()).toMatchObject({ id });

	expectOk(await dictation.toggle());
	expect(dictation.outcome()).toBeUndefined();
	expect(dictation.result(id)).toMatchObject({ status: 'kept' });
});

test('transcribing again and hearing nothing leaves the text the note holds', async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	heard.get(id)?.settle('said the first time');
	await settled();
	const note = noteOf(id);
	expect(note).toEqual({
		id,
		recording: { status: 'copied', durationMs: 1000 },
		text: 'said the first time',
	});

	dictation.transcribe(id);
	await settled();
	expect(dictation.result(id)).toEqual({
		status: 'transcribing',
		durationMs: 1000,
	});
	// Nothing is written until there is new text.
	expect(noteOf(id)).toEqual(note);
	heard.get(id)?.settle('');
	await settled();
	expect(dictation.result(id)).toMatchObject({
		status: 'kept',
		problem: 'NoSpeech',
	});
	expect(noteOf(id)).toEqual(note);

	dictation.transcribe(id);
	await settled();
	heard.get(id)?.settle('said the second time');
	await settled();
	expect(noteOf(id)?.text).toBe('said the second time');
	expect(copied).toEqual(['said the first time', 'said the second time']);
});

test('text that cannot be saved is still delivered, and its result says the note lacks it', async () => {
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	diskFull = true;
	heard.get(id)?.settle('words worth more than the note');
	await settled();

	expect(copied).toEqual(['words worth more than the note']);
	expect(dictation.result(id)).toEqual({
		status: 'copied',
		durationMs: 1000,
		problem: 'TextNotSaved',
		reason: expect.stringContaining('The disk is full'),
	});
	// The note is as the stop left it, and reads as interrupted after a restart.
	expect(noteOf(id)).toEqual({
		id,
		recording: { status: 'transcribing', durationMs: 1000 },
		text: '',
	});
});

test('text whose first save fails and whose last one lands has no problem', async () => {
	expectOk(await dictation.toggle());
	const first = activeId;
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	expectOk(await dictation.toggle());
	await settled();
	// The second take's text cannot be saved while it waits its turn.
	diskFull = true;
	heard.get(id)?.settle('second');
	await settled();
	diskFull = false;
	heard.get(first)?.settle('first');
	await settled();

	expect(copied).toEqual(['first', 'second']);
	const recording = { status: 'copied', durationMs: 1000 } as const;
	expect(dictation.result(id)).toEqual(recording);
	expect(noteOf(id)).toEqual({ id, recording, text: 'second' });
});

test('a take says cleaning while cleanup runs, then goes out cleaned with its original kept', async () => {
	const answer = later<void>();
	clean = async () => {
		await answer.promise;
		return { outcome: 'cleaned', text: 'Ship it on Friday.' };
	};
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	heard.get(id)?.settle('ship it on friday');
	await settled();

	// The text from before cleanup is in the note while the model is asked.
	const cleaning = { status: 'cleaning', durationMs: 1000 } as const;
	expect(dictation.result(id)).toEqual(cleaning);
	expect(noteOf(id)).toEqual({
		id,
		recording: cleaning,
		text: 'ship it on friday',
	});
	expect(copied).toEqual([]);

	answer.settle();
	await settled();
	const recording = {
		status: 'copied',
		durationMs: 1000,
		original: 'ship it on friday',
	} as const;
	expect(copied).toEqual(['Ship it on Friday.']);
	expect(dictation.result(id)).toEqual(recording);
	expect(noteOf(id)).toEqual({ id, recording, text: 'Ship it on Friday.' });
});

test('a take cleanup could not clean goes out as transcribed, and says why', async () => {
	clean = async () => ({
		outcome: 'notCleaned',
		reason: 'Cleanup answered nothing.',
	});
	expectOk(await dictation.toggle());
	expectOk(await dictation.toggle());
	const id = activeId;
	await settled();
	heard.get(id)?.settle('ship it on friday');
	await settled();

	const recording = {
		status: 'copied',
		durationMs: 1000,
		problem: 'NotCleaned',
		reason: 'Cleanup answered nothing.',
	} as const;
	expect(copied).toEqual(['ship it on friday']);
	expect(dictation.result(id)).toEqual(recording);
	expect(noteOf(id)).toEqual({ id, recording, text: 'ship it on friday' });
});
