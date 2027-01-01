import { defineErrors, messageOf } from 'wellcrafted/error';
import { Err, Ok, tryAsync } from 'wellcrafted/result';

import { dictionary, readDictionary } from './dictionary.browser.ts';
import { originOf } from './transcription-server.ts';

// Session-only. Reloading a shared browser must not silently reuse a destination.
export const browserEndpoint = $state({
	url: '',
	get destination() {
		return destination(this.url);
	},
});

/** Preview the same absolute URL we will send to, including its path and query. */
function destination(endpoint: string) {
	const address = endpoint.trim();
	if (!/^https?:\/\/[^/]/i.test(address) || /[\\\s#]/.test(address)) return;
	if (!originOf(address)) return;
	const url = new URL(address);
	if (url.username || url.password) return;
	return url.href;
}

const TranscriptionError = defineErrors({
	InvalidDestination: () => ({
		message: 'Enter an HTTPS transcription URL or use HTTP on localhost.',
	}),
	EmptyAudio: () => ({ message: 'The recording is empty.' }),
	DictionaryUnavailable: (cause: unknown) => ({
		message: 'Could not read the dictionary. ' + messageOf(cause),
	}),
	NoResponse: () => ({
		message:
			'No response from the transcription server. Check the URL and whether the server allows requests from this site.',
	}),
	Http: ({ status }: { status: number }) => ({
		message: `The transcription server returned HTTP ${status}.`,
		status,
	}),
	NoText: () => ({ message: 'The transcription server returned no text.' }),
});

/** Use the URL that was confirmed, never a later edit to the setting. */
export async function transcribe(audio: Blob, endpoint: string) {
	const url = destination(endpoint);
	if (!url) return TranscriptionError.InvalidDestination();
	if (!audio.size) return TranscriptionError.EmptyAudio();
	const { data: text, error } = await tryAsync({
		try: readDictionary,
		catch: TranscriptionError.DictionaryUnavailable,
	});
	if (error !== null) return Err(error);
	const { prompt, correct } = dictionary(text);
	const body = new FormData();
	body.set('file', audio, 'recording.webm');
	// Omit language so the server detects it from the recording.
	body.set('model', 'whisper-1');
	if (prompt) body.set('prompt', prompt);

	const { data: response, error: failure } = await tryAsync({
		try: () =>
			fetch(url, {
				method: 'POST',
				body,
				credentials: 'omit',
				redirect: 'error',
				referrerPolicy: 'no-referrer',
				signal: AbortSignal.timeout(120_000),
			}),
		catch: () => TranscriptionError.NoResponse(),
	});
	if (failure !== null) return Err(failure);
	if (!response.ok) return TranscriptionError.Http({ status: response.status });
	const answer: unknown = await response.json().catch(() => null);
	if (
		!answer ||
		typeof answer !== 'object' ||
		!('text' in answer) ||
		typeof answer.text !== 'string' ||
		!answer.text.trim()
	) {
		return TranscriptionError.NoText();
	}
	return Ok(correct(answer.text.trim()));
}
