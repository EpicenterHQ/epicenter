import { defineErrors, messageOf } from 'wellcrafted/error';
import { Err, Ok, tryAsync } from 'wellcrafted/result';

import type { History_Serialize, Listed_Serialize } from './bindings.gen.ts';
import {
	closeRecordings,
	type NewRecording,
	openRecordings,
} from './library.browser.ts';
import { browserEndpoint, transcribe } from './transcription.browser.svelte.ts';

const RecordingError = defineErrors({
	Library: (cause: unknown) => ({ message: messageOf(cause) }),
	Clipboard: (cause: unknown) => ({ message: messageOf(cause) }),
	Download: (cause: unknown) => ({ message: messageOf(cause) }),
	MissingEndpoint: () => ({
		message: 'Set a transcription URL in Settings first.',
	}),
	NotFound: () => ({ message: 'Recording not found.' }),
	NoTranscript: () => ({ message: 'The latest recording has no transcript.' }),
});

async function playback(id: string) {
	const url = URL.createObjectURL(await (await openRecordings()).audio(id));
	return { url, release: () => URL.revokeObjectURL(url) };
}

function withLibrary<T>(
	work: (db: Awaited<ReturnType<typeof openRecordings>>) => Promise<T>,
) {
	return tryAsync({
		try: () => openRecordings().then(work),
		catch: RecordingError.Library,
	});
}

export const browserRecordings = {
	desktop: false as const,
	get canTranscribe() {
		return !!browserEndpoint.destination;
	},
	playback,
	close: closeRecordings,
	async save(entry: NewRecording, audio: Blob) {
		await (await openRecordings()).save(entry, audio);
	},
	list: () =>
		withLibrary(async (db): Promise<History_Serialize> => {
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
		withLibrary(async (db) => {
			await db.correct(id, base, text);
			return null;
		}),
	remove: (ids: string[]) =>
		withLibrary(async (db) => {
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
	async copyLatest() {
		const { data, error } = await withLibrary((db) => db.latest());
		if (error !== null) return Err(error);
		if (!data?.transcript) return RecordingError.NoTranscript();
		const text = data.transcript;
		return tryAsync({
			try: () => navigator.clipboard.writeText(text),
			catch: RecordingError.Clipboard,
		});
	},
	reveal: (id: string) =>
		tryAsync({
			try: async () => {
				const audio = await playback(id);
				const link = document.createElement('a');
				link.href = audio.url;
				link.download = id + '.webm';
				link.click();
				setTimeout(audio.release, 60_000);
				return null;
			},
			catch: RecordingError.Download,
		}),
};

/** Keep the confirmed URL and the original edit base for the whole upload. */
export async function upload(
	id: string,
	consent?: {
		send(url: string): Promise<boolean>;
		replace(text: string): Promise<boolean>;
	},
) {
	const url = browserEndpoint.destination;
	if (!url) return RecordingError.MissingEndpoint();
	const { data: source, error } = await withLibrary(async (db) => ({
		db,
		row: await db.get(id),
	}));
	if (error !== null) return Err(error);
	const { db, row } = source;
	if (!row) return RecordingError.NotFound();
	if (!consent || !(await consent.send(url))) return Ok(null);

	const { data: audio, error: readError } = await tryAsync({
		try: () => db.audio(id),
		catch: RecordingError.Library,
	});
	if (readError !== null) return Err(readError);
	const { data: text, error: failure } = await transcribe(audio, url);
	if (failure !== null) return Err(failure);
	if (row.transcript && !(await consent.replace(text))) return Ok(null);
	return tryAsync({
		try: () => db.correct(id, row.transcript ?? '', text),
		catch: RecordingError.Library,
	});
}
