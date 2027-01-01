import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';

import {
	readDictionary,
	saveDictionary,
	transcribe,
} from './browser-preferences';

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

	expect(await transcribe(audio, endpoint)).toBe('1 Main St in 東京.');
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
	const result = await transcribe(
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
		await expect(transcribe(audio, url)).rejects.toThrow('HTTPS');
	}
	expect(send).not.toHaveBeenCalled();
});

test('reports server failures and invalid answers without returning them as transcripts', async () => {
	using send = spyOn(globalThis, 'fetch')
		.mockRejectedValueOnce(new TypeError('Failed to fetch'))
		.mockResolvedValueOnce(new Response('private error', { status: 403 }))
		.mockResolvedValueOnce(new Response('<html>'))
		.mockResolvedValueOnce(Response.json({ text: '  ' }));
	await expect(transcribe(audio, endpoint)).rejects.toThrow('No response');
	await expect(transcribe(audio, endpoint)).rejects.toThrow('HTTP 403');
	await expect(transcribe(audio, endpoint)).rejects.toThrow('no text');
	await expect(transcribe(audio, endpoint)).rejects.toThrow('no text');
	expect(send).toHaveBeenCalledTimes(4);
});
