import { afterEach, beforeAll, beforeEach, expect, mock, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';
import type { dictation as Dictation } from './dictation.svelte';
import type { Recorder } from './platform/recorder/recorder';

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
function later<T>() {
	let settle!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		settle = done;
	});
	return { promise, settle };
}

/** Let every pending promise callback run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

const stored = new Map<string, string>([
	[
		'settings.json',
		JSON.stringify({
			'transcription.provider': 'local',
			'transcription.local.model': 'test-model',
			'output.paste': false,
			'output.sounds': false,
			'output.pauseMedia': false,
		}),
	],
]);
const files = {
	keptIn: 'memory',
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
	write: async (path: string, contents: string | Uint8Array) => {
		stored.set(path, String(contents));
		return Ok(undefined);
	},
	remove: async (path: string) => {
		stored.delete(path);
		return Ok(undefined);
	},
	url: async (path: string) => Ok(path),
	size: async () => Ok(0),
};

let activeId: string;
let onEnded: Parameters<Recorder['start']>[1]['onEnded'];
let closing: Promise<void> | undefined;
const heard = new Map<string, ReturnType<typeof later<string>>>();
const copied: string[] = [];

const recorder = {
	start: mock(async (id: string, options: Parameters<Recorder['start']>[1]) => {
		activeId = id;
		onEnded = options.onEnded;
		return Ok(null);
	}),
	stop: async () => {
		const id = activeId;
		await closing;
		return Ok({ id, durationMs: 1000 });
	},
} satisfies Pick<Recorder, 'start' | 'stop'>;

let dictation: typeof Dictation;

beforeAll(async () => {
	mock.module('./platform', () => ({
		files,
		recorder,
		local: {
			transcribe: async (source: { kind: string; id: string }) => {
				const text = later<string>();
				heard.set(source.id, text);
				return Ok(await text.promise);
			},
		},
		servers: {},
		media: { pause: async () => [], resume: async () => {} },
		paste: { available: false },
		copyText: async (text: string) => {
			copied.push(text);
			return Ok(undefined);
		},
		autostart: {},
		pill: {},
		shortcuts: {},
		outside: {},
	}));
	({ dictation } = await import('./dictation.svelte'));
});

beforeEach(() => {
	closing = undefined;
	recorder.start.mockClear();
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
		expect(recorder.start).toHaveBeenCalledTimes(1);
	} finally {
		closed.settle(undefined);
		await stopping;
	}
	expect(expectOk(await stopping)).toEqual({ recording: false, id: activeId });
	expect(dictation.take()).toEqual({ kind: 'idle' });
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

test('an interrupted recording sends an ended notice and keeps the take', async () => {
	const notices: unknown[] = [];
	const stopTelling = dictation.onNotice((notice) => notices.push(notice));
	try {
		expectOk(await dictation.toggle());
		const id = activeId;
		onEnded('deviceDisconnected');
		await settled();

		expect(notices).toContainEqual({
			kind: 'ended',
			reason: 'deviceDisconnected',
		});
		expect(dictation.take()).toEqual({ kind: 'idle' });
		heard.get(id)?.settle('what was recorded');
		await settled();
		expect(stored.get(`recordings/${id}.md`)).toContain('what was recorded');
		expect(copied).toEqual(['what was recorded']);
	} finally {
		stopTelling();
	}
});
