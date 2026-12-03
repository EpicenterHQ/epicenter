/**
 * Dictation's microphone and hands-free sessions, driven through a fake
 * recorder. Each test holds the recorder or the model mid-answer to reach
 * the moments a person can press into.
 */
import { beforeAll, expect, mock, test } from 'bun:test';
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
/** What `handsFree.stop` answers, once the test settles it. */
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

test('Record does nothing while hands-free is still closing', async () => {
	closing = later();
	expect((await dictation.setHandsFree(true)).data).toEqual({
		listening: true,
	});
	const off = dictation.setHandsFree(false);
	await settled();

	expect(dictation.handsFree()).toEqual({ kind: 'off' });
	expect((await dictation.toggle()).data).toEqual({ recording: false });
	expect(dictation.hold(true)).toBeUndefined();
	expect(recorderStarts).toEqual([]);

	closing.settle(null);
	expect((await off).data).toEqual({ listening: false });
	expect(dictation.take()).toEqual({ kind: 'idle' });
	expect((await dictation.toggle()).data).toEqual({ recording: true });
	expect(recorderStarts).toHaveLength(1);
	await dictation.cancel();
});

test('turning hands-free on while it closes changes nothing', async () => {
	closing = later();
	await dictation.setHandsFree(true);
	const off = dictation.setHandsFree(false);
	await settled();
	expect((await dictation.setHandsFree(true)).data).toEqual({
		listening: false,
	});
	closing.settle(null);
	await off;
	expect(dictation.handsFree()).toEqual({ kind: 'off' });
});

test('a phrase from the last session does not join the next one', async () => {
	closing = later();
	closing.settle(null);
	await dictation.setHandsFree(true);
	session.onPhrase(phrase('20260101T000000000-alpha'));
	await settled();
	await dictation.setHandsFree(false);

	await dictation.setHandsFree(true);
	session.onPhrase(phrase('20260101T000001000-bravo'));
	await settled();

	heard.get('20260101T000000000-alpha')?.settle('alpha');
	await settled();
	heard.get('20260101T000001000-bravo')?.settle('bravo');
	await settled();

	expect(copied).toEqual(['alpha', 'bravo']);
	await dictation.setHandsFree(false);
});

test('a phrase shows as recording, and the one under way when hands-free stops is kept with its session', async () => {
	closing = later();
	copied.length = 0;
	await dictation.setHandsFree(true);
	session.onPhrase(phrase('20260101T000002000-charlie'));
	session.onSpeech('20260101T000003000-delta');
	expect(dictation.take()).toMatchObject({
		kind: 'recording',
		trigger: 'voice',
	});
	const off = dictation.setHandsFree(false);
	expect(dictation.take()).toEqual({ kind: 'stopping' });
	closing.settle(phrase('20260101T000003000-delta'));
	await off;
	await settled();

	heard.get('20260101T000002000-charlie')?.settle('charlie');
	await settled();
	heard.get('20260101T000003000-delta')?.settle('delta');
	await settled();
	expect(copied).toEqual(['charlie', 'charlie delta']);
});

test('a microphone that ends on its own turns hands-free off', async () => {
	closing = later();
	closing.settle(null);
	const told: string[] = [];
	const stopTelling = dictation.onNotice((notice) => told.push(notice.kind));
	await dictation.setHandsFree(true);
	session.onEnded('deviceLost');
	await settled();
	stopTelling();
	expect(told).toEqual(['ended']);
	expect(dictation.handsFree()).toEqual({ kind: 'off' });
});
