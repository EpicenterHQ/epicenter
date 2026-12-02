/**
 * What Whispering asks of the person's OpenAI-compatible servers, in the
 * desktop app (`native.ts`, Rust and the Keychain) and in a browser
 * (`browser.ts`, `fetch` and the page's storage):
 *
 * - `transcribe`: send a recording, or an audio file, to
 *   `POST <base>/audio/transcriptions`.
 * - `complete`: send text and instructions to `POST <base>/chat/completions`,
 *   which cleanup uses.
 * - `setKey` and `hasKey`: keep each server's API key.
 *
 * A key is kept per server origin and never read back by the page: `hasKey`
 * says whether one is kept, and only the sending side uses it. A cleanup
 * server at the transcription server's origin uses the same key.
 */
import {
	defineErrors,
	extractErrorMessage,
	type InferErrors,
} from 'wellcrafted/error';
import type { Result } from 'wellcrafted/result';
import type { Server } from '../../transcription-server';

/** Why a server gave no text, as `ServerError` in `servers.rs` says it. */
export type ServerError =
	| { name: 'NoAudio'; message: string }
	| { name: 'Unauthorized'; message: string }
	| { name: 'Rejected'; status: number; message: string }
	| { name: 'Unreachable'; message: string }
	| { name: 'BadResponse'; message: string }
	| { name: 'KeyUnreadable'; message: string };

export const ServersError = defineErrors({
	/** The request failed in a way `ServerError` does not name. */
	Failed: ({ cause }: { cause: unknown }) => ({
		message: `The server could not be asked: ${extractErrorMessage(cause)}`,
		cause,
	}),
	KeyFailed: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
		cause,
	}),
	/** Asked of a browser tab to read a file by its path, which only the desktop app can. */
	NeedsDesktop: ({ path }: { path: string }) => ({
		message: `Only the desktop app can read ${path}.`,
	}),
});
export type ServersError = InferErrors<typeof ServersError>;

/** What `complete` sends: instructions, and the text they apply to. */
export type Completion = {
	/** The system message: what to do with `text`. */
	instructions: string;
	/** The user message, alone, so nothing else in it reads as text to change. */
	text: string;
	/** How long the server may take before the request is given up. */
	timeoutMs: number;
};

export type Servers = {
	/** Where a key is kept, as a person reads it: "the macOS Keychain". */
	keyKeptIn: string;
	/**
	 * The text of `source`'s audio, from `server`. `hints.prompt`, when
	 * given, goes as the request's `prompt`: words the server should spell
	 * as given. `hints.language` goes as its `language`.
	 */
	transcribe(
		source: AudioSource,
		server: Server,
		hints: TranscriptionHints,
	): Promise<Result<string, ServerError | ServersError>>;
	/** The answer of the chat model `server` to `completion`, trimmed. */
	complete(
		server: Server,
		completion: Completion,
	): Promise<Result<string, ServerError | ServersError>>;
	/** Keep `key` for the server at `baseUrl`; an empty key forgets the one kept. */
	setKey(baseUrl: string, key: string): Promise<Result<void, ServersError>>;
	/** Whether a key is kept for the server at `baseUrl`. */
	hasKey(baseUrl: string): Promise<Result<boolean, ServersError>>;
};

/** What helps a transcription, when the person has given any. */
export type TranscriptionHints = {
	/** Words to spell as written. */
	prompt?: string;
	/** The language spoken, as a two-letter code; left out to have it detected. */
	language?: string;
};

/**
 * Audio to transcribe: a saved recording, by its id, or any audio file, by
 * its absolute path. The side that sends it reads it (`audio.rs` on the
 * desktop), so the page never holds the audio. Only the desktop app reads
 * a file, and it refuses a relative path.
 */
export type AudioSource =
	| { kind: 'recording'; id: string }
	| { kind: 'file'; path: string };
