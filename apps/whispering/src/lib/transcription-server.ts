/**
 * The transcription server: an OpenAI-compatible address and model. Its API
 * key is not here; Rust keeps one per origin in the Keychain (`keys.rs`).
 */
import { Ok, trySync } from 'wellcrafted/result';

/**
 * Servers the settings form can fill in. A preset only fills the fields; a
 * preset without a model leaves the model field as it is.
 */
export const PRESETS: { label: string; baseUrl: string; model?: string }[] = [
	{ label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'whisper-1' },
	{
		label: 'Groq',
		baseUrl: 'https://api.groq.com/openai/v1',
		model: 'whisper-large-v3-turbo',
	},
	{
		label: 'FonadaLabs',
		baseUrl: 'https://api.fonada.ai/v3/asr/transcribe',
		model: 'kapture_v3_1',
	},
	{ label: 'Local server', baseUrl: 'http://localhost:8000/v1' },
];

export const FONADALABS_URL = 'https://api.fonada.ai/v3/asr/transcribe';

/** The origin of `baseUrl` (`https://api.openai.com`), or undefined when it is not a trusted https:// (or loopback http://) address. */
export function originOf(baseUrl: string): string | undefined {
	// `new URL`, not `URL.parse`: an older macOS's WebView lacks `URL.parse`.
	const { data: url } = trySync({
		try: (): URL | undefined => new URL(baseUrl.trim()),
		catch: () => Ok(undefined),
	});
	if (!url || url.hostname.endsWith('.')) return undefined;
	const local =
		url.hostname === 'localhost' ||
		url.hostname === '127.0.0.1' ||
		url.hostname === '[::1]';
	if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')))
		return undefined;
	return url.origin;
}
