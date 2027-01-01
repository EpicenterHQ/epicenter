import { originOf } from './transcription-server';

const DICTIONARY = 'dictionary.txt';

export async function readDictionary(): Promise<string> {
	const root = await navigator.storage.getDirectory();
	try {
		const file = await root.getFileHandle(DICTIONARY);
		return await (await file.getFile()).text();
	} catch (error) {
		if (error instanceof DOMException && error.name === 'NotFoundError') {
			return '';
		}
		throw error;
	}
}

export async function saveDictionary(text: string) {
	const root = await navigator.storage.getDirectory();
	const file = await root.getFileHandle(DICTIONARY, { create: true });
	await new Blob([text]).stream().pipeTo(await file.createWritable());
}

/** Match dictionary.rs. Only bare lines may leave the browser as a prompt. */
function dictionary(text: string) {
	const hints = new Set<string>();
	const rules = new Map<string, string>();
	for (const entry of text.split('\n')) {
		const line = entry.trim();
		if (!line) continue;
		const arrow = line.indexOf('->');
		if (arrow < 0) {
			hints.add(line);
			continue;
		}
		const heard = line.slice(0, arrow).trim().toLowerCase();
		if (heard) rules.set(heard, line.slice(arrow + 2).trim());
	}

	return {
		prompt: hints.size ? `${[...hints].join(', ')}.` : undefined,
		correct(transcript: string) {
			if (!rules.size) return transcript;
			// Leftmost, longest whole phrase. Never match our own output.
			const phrases = [...rules.keys()]
				.sort((a, b) => b.length - a.length)
				.map((phrase) => RegExp.escape(phrase))
				.join('|');
			const word = String.raw`[\p{L}\p{N}]`;
			const pattern = new RegExp(
				`(?<!${word})(${phrases})(?!${word}),?`,
				'giu',
			);
			let result = '';
			let at = 0;
			for (const match of transcript.matchAll(pattern)) {
				result += transcript.slice(at, match.index);
				at = match.index + match[0].length;
				const heard = match[1]!;
				const written = rules.get(heard.toLowerCase()) ?? heard;
				if (written) {
					result += written + match[0].slice(heard.length);
					continue;
				}
				// A deletion consumes the optional comma and just one separator.
				const next = transcript[at];
				if (next === ' ' || next === '\t') at++;
				else if (!next || /[\r\n,.!?;:]/.test(next)) {
					result = result.replace(/[ \t]$/, '');
				}
			}
			return result + transcript.slice(at);
		},
	};
}

/** Preview the same absolute URL we will send to, including its path and query. */
export function destination(endpoint: string) {
	const address = endpoint.trim();
	if (!/^https?:\/\/[^/]/i.test(address) || /[\\\s#]/.test(address)) return;
	if (!originOf(address)) return;
	const url = new URL(address);
	if (url.username || url.password) return;
	return url.href;
}

/** Called only after the person confirms the destination for this recording. */
export async function transcribe(
	audio: Blob,
	endpoint: string,
): Promise<string> {
	const url = destination(endpoint);
	if (!url) {
		throw new Error(
			'Enter an HTTPS transcription URL or use HTTP on localhost.',
		);
	}
	if (!audio.size) throw new Error('The recording is empty.');
	const { prompt, correct } = dictionary(await readDictionary());
	const body = new FormData();
	body.set('file', audio, 'recording.webm');
	// Omit language so the server detects it from the recording.
	body.set('model', 'whisper-1');
	if (prompt) body.set('prompt', prompt);

	const response = await fetch(url, {
		method: 'POST',
		body,
		credentials: 'omit',
		redirect: 'error',
		referrerPolicy: 'no-referrer',
		signal: AbortSignal.timeout(120_000),
	}).catch(() => {
		throw new Error(
			'No response from the transcription server. Check the URL and whether the server allows requests from this site.',
		);
	});
	if (!response.ok) {
		throw new Error(
			`The transcription server returned HTTP ${response.status}.`,
		);
	}
	const answer: unknown = await response.json().catch(() => null);
	if (
		!answer ||
		typeof answer !== 'object' ||
		!('text' in answer) ||
		typeof answer.text !== 'string' ||
		!answer.text.trim()
	) {
		throw new Error('The transcription server returned no text.');
	}
	return correct(answer.text.trim());
}
