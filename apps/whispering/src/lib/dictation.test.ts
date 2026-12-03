/**
 * Dictation's microphone and hands-free sessions, driven through a fake
 * recorder. Each test holds the recorder or the model mid-answer to reach
 * the moments a person can press into.
 */
import { afterEach, beforeAll, beforeEach, expect, mock, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { Ok } from 'wellcrafted/result';
import type { dictation as Dictation } from './dictation.svelte';
import type { HeardTake } from './platform/recorder/recorder';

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
const settled = () => new Promise((done) => setTimeout(done, 20));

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

type Listening = {
	onSpeech: (id: string) => void;
	onPhrase: (take: HeardTake) => void;
	onEnded: (reason: 'deviceLost') => void;
};
/** The callbacks of the hands-free session the recorder holds open now. */
let session: Listening;
/** What `handsFree.stop` answers: nothing at once, unless a test holds it. */
let closing = later<HeardTake | null>();
const recorderStarts: string[] = [];
/** What each phrase transcribes to, settled by the test. */
const heard = new Map<string, ReturnType<typeof later<string>>>();
const copied: string[] = [];

const recorder = {
	start: async (id: string) => {
		recorderStarts.push(id);
		return Ok(null);
	},
	stop: async () => Ok({ id: 'take', durationMs: 1000 }),
	inputs: async () => Ok([]),
	listen: async () => Ok(() => {}),
	handsFree: {
		start: async (options: Listening) => {
			session = options;
			return Ok(null);
		},
		stop: async () => Ok(await closing.promise),
	},
};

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

/** A phrase long enough to be kept as speech. */
const phrase = (id: string): HeardTake => ({
	id,
	durationMs: 2000,
	voicedMs: 1500,
});

beforeEach(() => {
	closing = later();
	closing.settle(null);
	recorderStarts.length = 0;
	copied.length = 0;
});

// One dictation serves every test; each leaves the microphone closed and
// nothing transcribing, so no test waits on another's turn.
afterEach(async () => {
	closing.settle(null);
	await dictation.setHandsFree(false);
	await dictation.cancel();
	for (const text of heard.values()) text.settle('');
	heard.clear();
	await settled();
});

test('no press opens the microphone while hands-free is still closing', async () => {
	await dictation.setHandsFree(true);
	closing = later();
	const off = dictation.setHandsFree(false);
	await settled();

	expect(dictation.handsFree()).toEqual({ kind: 'off' });
	expect((await dictation.toggle()).data).toEqual({ recording: false });
	dictation.hold(true);
	dictation.hold(false);
	expect((await dictation.setHandsFree(true)).data).toEqual({
		listening: false,
	});
	expect(recorderStarts).toEqual([]);

	closing.settle(null);
	await off;
	expect((await dictation.toggle()).data).toEqual({ recording: true });
});

test('a phrase from the last session does not join the next one', async () => {
	await dictation.setHandsFree(true);
	session.onPhrase(phrase('20260101T000000000-alpha'));
	await dictation.setHandsFree(false);
	await dictation.setHandsFree(true);
	session.onPhrase(phrase('20260101T000001000-bravo'));
	await settled();

	heard.get('20260101T000000000-alpha')?.settle('alpha');
	await settled();
	heard.get('20260101T000001000-bravo')?.settle('bravo');
	await settled();
	expect(copied).toEqual(['alpha', 'bravo']);
});

test('a hands-free phrase shows as recording, then as stopping when hands-free turns off', async () => {
	await dictation.setHandsFree(true);
	session.onSpeech('20260101T000002000-charlie');
	expect(dictation.take()).toMatchObject({
		kind: 'recording',
		trigger: 'voice',
	});
	closing = later();
	const off = dictation.setHandsFree(false);
	expect(dictation.take()).toEqual({ kind: 'stopping' });
	closing.settle(null);
	await off;
	expect(dictation.take()).toEqual({ kind: 'idle' });
});

test('the phrase under way when hands-free turns off joins its session', async () => {
	await dictation.setHandsFree(true);
	session.onPhrase(phrase('20260101T000003000-delta'));
	session.onSpeech('20260101T000004000-echo');
	closing = later();
	const off = dictation.setHandsFree(false);
	closing.settle(phrase('20260101T000004000-echo'));
	await off;
	await settled();

	heard.get('20260101T000003000-delta')?.settle('delta');
	await settled();
	heard.get('20260101T000004000-echo')?.settle('echo');
	await settled();
	expect(copied).toEqual(['delta', 'delta echo']);
});

test('a microphone that ends on its own turns hands-free off and says so', async () => {
	const told: string[] = [];
	const stopTelling = dictation.onNotice((notice) => told.push(notice.kind));
	await dictation.setHandsFree(true);
	session.onEnded('deviceLost');
	await settled();
	stopTelling();
	expect(told).toEqual(['ended']);
	expect(dictation.handsFree()).toEqual({ kind: 'off' });
});
