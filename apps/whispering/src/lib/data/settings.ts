/**
 * The person's settings, in `settings.json`: one flat object, one key per
 * setting, each with a default. `SCHEMA` is the one place a setting is
 * defined; the `Settings` type and the defaults come from it.
 *
 * ```json
 * {
 * 	"transcription.provider": "server",
 * 	"transcription.local.model": "...",
 * 	"transcription.language": "",
 * 	"transcription.server.baseUrl": "https://api.openai.com/v1",
 * 	"transcription.server.model": "whisper-1",
 * 	"microphone": null,
 * 	"shortcut.toggle": "CommandOrControl+Shift+Semicolon",
 * 	"shortcut.hold": "",
 * 	"shortcut.handsFree": "",
 * 	"shortcut.escapeCancels": true,
 * 	"output.paste": false,
 * 	"output.pauseMedia": false,
 * 	"output.sounds": false,
 * 	"output.pill": true,
 * 	"recordings.keepDays": null,
 * 	"cleanup.enabled": false,
 * 	"cleanup.baseUrl": "",
 * 	"cleanup.model": "",
 * 	"outside.enabled": true
 * }
 * ```
 *
 * No key is ever missing from what `read` answers: a file that is not
 * there, or a value of the wrong kind, reads as that key's default. So
 * "not set up" is never a missing key; it is an empty address or model,
 * which `transcriber` and `cleanupServer` work out.
 */
import { type Static, Type } from 'typebox';
import { Value } from 'typebox/value';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';
import { files } from '../platform';
import type { Server } from '../transcription-server';

const PATH = 'settings.json';

export const SCHEMA = Type.Object({
	/** Which of the two below transcribes a take. */
	'transcription.provider': Type.Union(
		[Type.Literal('local'), Type.Literal('server')],
		{ default: 'local', description: 'Where Whispering transcribes a take.' },
	),
	/** The on-device model's id, as the model catalog names it. Parakeet until another is chosen. */
	'transcription.local.model': Type.String({
		default:
			'handy-computer/parakeet-tdt-0.6b-v3-gguf@main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf',
		description: 'The model ID from the on-device model catalog.',
	}),
	/**
	 * The language dictated in, as a two-letter code (`languages.ts`); empty
	 * to have it detected. It reaches a Whisper model and a server; Parakeet
	 * always detects.
	 */
	'transcription.language': Type.String({
		default: '',
		description:
			'A two-letter language code. Leave blank to detect the language.',
	}),
	/** The OpenAI-compatible server's address; empty until one is saved. */
	'transcription.server.baseUrl': Type.String({
		default: '',
		description: 'The address of the OpenAI-compatible transcription server.',
	}),
	'transcription.server.model': Type.String({
		default: '',
		description: 'The transcription model name used by the server.',
	}),
	/**
	 * The microphone's id, or null for the system default. An id means
	 * something only on the computer that listed it.
	 */
	microphone: Type.Union([Type.String(), Type.Null()], {
		default: null,
		description:
			'A microphone ID on this device. Leave it empty for the system default.',
	}),
	/**
	 * The keys that record from any app, as the desktop app's shortcut
	 * parser reads them (`shortcut.ts`). An empty one is off.
	 */
	'shortcut.toggle': Type.String({
		default: 'CommandOrControl+Shift+Semicolon',
		description: 'Starts and stops recording. Enter a chord like Control+KeyD.',
	}),
	'shortcut.hold': Type.String({
		default: '',
		description: 'Records while held. Enter a chord like Alt+Space.',
	}),
	'shortcut.handsFree': Type.String({
		default: '',
		description:
			'Turns hands-free on and off. Enter a chord like Control+KeyD.',
	}),
	'shortcut.escapeCancels': Type.Boolean({
		default: true,
		description: 'Escape discards the current take.',
	}),
	/** The text is on the clipboard either way; this also presses the paste keys. */
	'output.paste': Type.Boolean({
		default: false,
		description:
			'Paste the finished transcript at the cursor after copying it.',
	}),
	'output.pauseMedia': Type.Boolean({
		default: false,
		description: 'Pause music and video while recording.',
	}),
	'output.sounds': Type.Boolean({
		default: false,
		description: 'Play a sound when a take starts and stops.',
	}),
	'output.pill': Type.Boolean({
		default: true,
		description: 'Show the recording pill over other apps.',
	}),
	/**
	 * How many days a recording is kept; null keeps every one. An older
	 * recording is deleted, audio and note, after the next take and when
	 * the app opens.
	 */
	'recordings.keepDays': Type.Union(
		[Type.Integer({ minimum: 1 }), Type.Null()],
		{
			default: null,
			description:
				'Older recordings and transcripts are deleted after the next take and when the app opens. Leave it empty to keep them all.',
		},
	),
	/** Off keeps the cleanup model saved, so turning it back on needs nothing else. */
	'cleanup.enabled': Type.Boolean({
		default: false,
		description: 'Send each transcript to the cleanup model.',
	}),
	'cleanup.baseUrl': Type.String({
		default: '',
		description:
			'The cleanup server address. Leave blank to use the transcription server.',
	}),
	'cleanup.model': Type.String({
		default: '',
		description: 'The chat model that cleans up transcripts.',
	}),
	/**
	 * Whether the `whispering` command reaches this app. Off, the desktop
	 * app opens no socket file, so nothing outside the window can call an
	 * action (`platform/outside`).
	 */
	'outside.enabled': Type.Boolean({
		default: true,
		description:
			'Let the whispering command run actions from a terminal, a script or an agent on this computer.',
	}),
});

export type Settings = Static<typeof SCHEMA>;

/** Every setting at its default: what a fresh install reads. */
export const DEFAULTS = Value.Default(SCHEMA, {}) as Settings;

/** What transcribes a take: a model on this computer, or a server. */
export type Transcriber =
	| { kind: 'local'; model: string }
	| ({ kind: 'server' } & Server);

/** What transcribes a take with `settings`, or undefined when the chosen provider is not filled in. */
export function transcriber(settings: Settings): Transcriber | undefined {
	if (settings['transcription.provider'] === 'local') {
		const model = settings['transcription.local.model'];
		return model ? { kind: 'local', model } : undefined;
	}
	const baseUrl = settings['transcription.server.baseUrl'];
	const model = settings['transcription.server.model'];
	return baseUrl && model ? { kind: 'server', baseUrl, model } : undefined;
}

/** The server cleanup asks with `settings`, or undefined when cleanup is off or not filled in. */
export function cleanupServer(settings: Settings): Server | undefined {
	const model = settings['cleanup.model'];
	if (!settings['cleanup.enabled'] || !model) return undefined;
	const baseUrl =
		settings['cleanup.baseUrl'] || settings['transcription.server.baseUrl'];
	return baseUrl ? { baseUrl, model } : undefined;
}

const SettingsError = defineErrors({
	ReadFailed: ({ cause }: { cause: unknown }) => ({
		message: `${PATH} could not be read: ${extractErrorMessage(cause)}`,
		cause,
	}),
	WriteFailed: ({ cause }: { cause: unknown }) => ({
		message: `${PATH} could not be saved: ${extractErrorMessage(cause)}`,
		cause,
	}),
});

/**
 * The settings `json` holds. Each key is checked on its own, so a missing
 * or mistyped value costs that one setting and no other.
 */
function readSettings(json: unknown): Settings {
	const held: Record<string, unknown> =
		typeof json === 'object' && json !== null ? { ...json } : {};
	return Object.fromEntries(
		Object.entries(SCHEMA.properties).map(([key, schema]) => [
			key,
			Value.Check(schema, held[key])
				? held[key]
				: DEFAULTS[key as keyof Settings],
		]),
	) as Settings;
}

/** The settings kept; every default when the file is not there. */
async function read() {
	const read = await files.readMany([PATH]);
	if (read.error) return SettingsError.ReadFailed({ cause: read.error });
	const text = read.data.get(PATH);
	if (text === undefined) return Ok(DEFAULTS);
	try {
		return Ok(readSettings(JSON.parse(text)));
	} catch (cause) {
		return SettingsError.ReadFailed({ cause });
	}
}

export const settings = {
	read,

	/**
	 * Set the keys of `change`, keeping the rest as the file holds them
	 * now. Answers the settings written.
	 */
	async update(change: Partial<Settings>) {
		const before = await read();
		if (before.error) return before;
		const next = { ...before.data, ...change };
		const written = await files.write(
			PATH,
			`${JSON.stringify(next, null, '\t')}\n`,
		);
		if (written.error)
			return SettingsError.WriteFailed({ cause: written.error });
		return Ok(next);
	},
};
