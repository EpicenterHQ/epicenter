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
export function dictionary(text: string) {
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
