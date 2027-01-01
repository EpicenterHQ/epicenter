import { confirm } from '@epicenter/ui';
import { messageOf } from 'wellcrafted/error';
import { Err, tryAsync } from 'wellcrafted/result';

import type { History_Serialize, Listed_Serialize } from './bindings.gen.ts';
import { browserEndpoint } from './browser-endpoint.svelte.ts';
import { destination, transcribe } from './browser-preferences.ts';
import { type NewRecording, openRecordings } from './library.browser.ts';

function attempt<T>(work: () => Promise<T>) {
	return tryAsync({ try: work, catch: (cause) => Err(messageOf(cause)) });
}

export function createBrowserRecordings() {
	let opening: ReturnType<typeof openRecordings> | undefined;
	function library() {
		return (opening ??= openRecordings().catch((error) => {
			opening = undefined;
			throw error;
		}));
	}

	async function playback(id: string) {
		const url = URL.createObjectURL(await (await library()).audio(id));
		return { url, release: () => URL.revokeObjectURL(url) };
	}

	return {
		desktop: false as const,
		get canTranscribe() {
			return !!destination(browserEndpoint.url);
		},
		playback,
		async close() {
			const db = opening;
			opening = undefined;
			if (db) await (await db).close();
		},
		async save(entry: NewRecording, audio: Blob) {
			await (await library()).save(entry, audio);
		},
		list: () =>
			attempt(async (): Promise<History_Serialize> => {
				const db = await library();
				const rows = (await db.list()).map((entry): Listed_Serialize => ({
					id: entry.id,
					at: Date.parse(entry.recordedAt),
					audio: true,
					text: entry.transcript ?? '',
					note: {
						status: 'transcribed',
						durationMs: entry.durationMs ?? 0,
						...(entry.originalTranscript
							? { original: entry.originalTranscript }
							: {}),
					},
				}));
				return { rows, unsaved: [], error: null };
			}),
		correct: (id: string, base: string, text: string) =>
			attempt(async () => {
				await (await library()).correct(id, base, text);
				return null;
			}),
		remove: (ids: string[]) =>
			attempt(async () => {
				const db = await library();
				const failures: string[] = [];
				for (const id of ids) {
					try {
						await db.remove(id);
					} catch (cause) {
						failures.push(messageOf(cause));
					}
				}
				return failures;
			}),
		copyLatest: () =>
			attempt(async () => {
				const latest = await (await library()).latest();
				if (!latest?.transcript)
					throw new Error('The latest recording has no transcript.');
				await navigator.clipboard.writeText(latest.transcript);
				return null;
			}),
		reveal: (id: string) =>
			attempt(async () => {
				const audio = await playback(id);
				const link = document.createElement('a');
				link.href = audio.url;
				link.download = id + '.webm';
				link.click();
				setTimeout(audio.release, 60_000);
				return null;
			}),
		transcribe: (id: string) =>
			attempt(async () => {
				const url = destination(browserEndpoint.url);
				if (!url) throw new Error('Set a transcription URL in Settings first.');
				const db = await library();
				const row = await db.get(id);
				if (!row) throw new Error('Recording not found.');
				if (
					!(await confirm({
						title: 'Send this recording for transcription?',
						description:
							'Audio and saved dictionary hints will go to ' + url + '.',
						confirm: 'Send',
					}))
				)
					return null;
				const result = await transcribe(await db.audio(id), url);
				if (
					row.transcript &&
					!(await confirm({
						title: 'Replace the saved transcript?',
						description: result,
						confirm: 'Replace transcript',
					}))
				)
					return null;
				await db.correct(id, row.transcript ?? '', result);
				return null;
			}),
	};
}
