import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';

import '../../checks/runes.ts';
import { readDictionary, saveDictionary } from './dictionary.browser.ts';

const { transcribe } = await import('./transcription.browser.svelte.ts');

const audio = new File(['synthetic audio'], 'private-id.webm', {
	type: 'audio/webm',
});
const endpoint = 'https://speech.example/custom/transcribe?version=2';
const storage = Object.getOwnPropertyDescriptor(navigator, 'storage');
let files: Map<string, Blob>;

beforeEach(() => {
	files = new Map();
	Object.defineProperty(navigator, 'storage', {
		configurable: true,
		value: {
			getDirectory: async () => ({
				async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
					if (!files.has(name) && !options?.create) {
						throw new DOMException('Missing file', 'NotFoundError');
					}
					return {
						getFile: async () => files.get(name),
						async createWritable() {
							const chunks: Uint8Array<ArrayBuffer>[] = [];
							return new WritableStream({
								write(chunk) {
									chunks.push(chunk);
								},
								close() {
									files.set(name, new Blob(chunks));
								},
							});
						},
					};
				},
			}),
		},
	});
});

afterEach(() => {
	if (storage) Object.defineProperty(navigator, 'storage', storage);
	else Reflect.deleteProperty(navigator, 'storage');
});

test('only a requested transcription sends audio and unique spelling hints to the exact URL', async () => {
	using send = spyOn(globalThis, 'fetch').mockResolvedValue(
		Response.json({ text: 'Um, my address in 東京.' }),
	);
	expect(await readDictionary()).toBe('');
	const dictionary =
		'Tauri\r\n東京\r\nTauri\r\nmy address -> 1 Main St\r\num ->';
	await saveDictionary(dictionary);
	expect(await files.get('dictionary.txt')?.text()).toBe(dictionary);
	expect(send).not.toHaveBeenCalled();

	expect(await transcribe(audio, endpoint)).toEqual({
		data: '1 Main St in 東京.',
		error: null,
	});
	expect(send).toHaveBeenCalledTimes(1);
	const [url, options] = send.mock.calls[0]!;
	expect(url).toBe(endpoint);
	expect(options).toMatchObject({
		method: 'POST',
		credentials: 'omit',
		redirect: 'error',
		referrerPolicy: 'no-referrer',
	});
	expect(options?.headers).toBeUndefined();
	const body = options?.body;
	if (!(body instanceof FormData)) throw new Error('Expected multipart audio');
	expect([...body.keys()].sort()).toEqual(['file', 'model', 'prompt']);
	expect(body.get('model')).toBe('whisper-1');
	expect(body.get('prompt')).toBe('Tauri, 東京.');
	const file = body.get('file');
	if (!file || typeof file === 'string') throw new Error('Expected a file');
	expect(file.name).toBe('recording.webm');
	expect(await file.text()).toBe(await audio.text());
});

test('corrections stay local, match whole phrases once and preserve unrelated spacing', async () => {
	using send = spyOn(globalThis, 'fetch').mockResolvedValue(
		Response.json({
			text: 'Um, New York City, ÉCOUTE  réécoute.\n東京 東京都 C++ um.',
		}),
	);
	await saveDictionary(
		[
			'new -> Old',
			'new york -> NYC',
			'NEW YORK -> NY',
			'ny -> again',
			'écoute -> Écoute!',
			'東京 -> Tokyo',
			'c++ -> $1',
			'um ->',
		].join('\n'),
	);
	const { data: result } = await transcribe(
		audio,
		'http://[::1]:8000/v1/audio/transcriptions',
	);
	expect(result).toBe('NY City, Écoute!  réécoute.\nTokyo 東京都 $1.');
	const body = send.mock.calls[0]![1]?.body;
	expect(body instanceof FormData && !body.has('prompt')).toBe(true);
});

test('rejects unsafe or incomplete destinations before sending', async () => {
	using send = spyOn(globalThis, 'fetch').mockResolvedValue(
		Response.json({ text: 'unexpected' }),
	);
	for (const url of [
		'',
		'/audio/transcriptions',
		'https:example.org',
		'file:///tmp/audio',
		'http://speech.example',
		'http://localhost.example',
		'http://127.0.0.1@other.example',
		'https://name:password@speech.example',
		'https://speech.example/#fragment',
	]) {
		expect(await transcribe(audio, url)).toMatchObject({
			data: null,
			error: { name: 'InvalidDestination' },
		});
	}
	expect(send).not.toHaveBeenCalled();
});

test('empty audio and a missing dictionary store never reach the server', async () => {
	using send = spyOn(globalThis, 'fetch').mockRejectedValue(
		new Error('Unexpected upload'),
	);
	expect(await transcribe(new Blob(), endpoint)).toMatchObject({
		data: null,
		error: { name: 'EmptyAudio' },
	});
	using directory = spyOn(navigator.storage, 'getDirectory').mockRejectedValue(
		new Error('Storage unavailable'),
	);
	expect(await transcribe(audio, endpoint)).toMatchObject({
		data: null,
		error: { name: 'DictionaryUnavailable' },
	});
	expect(send).not.toHaveBeenCalled();
});

test('reports server failures and invalid answers without returning them as transcripts', async () => {
	using send = spyOn(globalThis, 'fetch')
		.mockRejectedValueOnce(new TypeError('Failed to fetch'))
		.mockResolvedValueOnce(new Response('private error', { status: 403 }))
		.mockResolvedValueOnce(new Response('<html>'))
		.mockResolvedValueOnce(Response.json({ text: '  ' }));
	for (const failure of [
		{ name: 'NoResponse' },
		{
			name: 'Http',
			status: 403,
			message: 'The transcription server returned HTTP 403.',
		},
		{ name: 'NoText' },
		{ name: 'NoText' },
	]) {
		expect(await transcribe(audio, endpoint)).toMatchObject({
			data: null,
			error: failure,
		});
	}
	expect(send).toHaveBeenCalledTimes(4);
});
