/**
 * Servers in the desktop app, through its own commands (`servers.rs`,
 * `keys.rs`). Rust reads the audio, keeps the API key in the Keychain and
 * talks to the server; the page passes what to send and the server's
 * address, and never holds the key.
 */
import { invoke } from '@tauri-apps/api/core';
import {
	defineErrors,
	extractErrorMessage,
	type InferErrors,
} from 'wellcrafted/error';
import { Err, tryAsync } from 'wellcrafted/result';
import type { Server } from '../transcription-server.ts';

/** Why a server gave no text, as `ServerError` in `servers.rs` says it. */
export type ServerError =
	| { name: 'NoAudio'; message: string }
	| { name: 'Unauthorized'; message: string }
	| { name: 'Rejected'; status: number; message: string }
	| { name: 'Unreachable'; message: string }
	| { name: 'BadResponse'; message: string }
	| { name: 'KeyUnreadable'; message: string };

const ServersError = defineErrors({
	/** The request failed in a way `ServerError` does not name. */
	Failed: ({ cause }: { cause: unknown }) => ({
		message: `The server could not be asked: ${extractErrorMessage(cause)}`,
		cause,
	}),
	KeyFailed: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
		cause,
	}),
});
export type ServersError = InferErrors<typeof ServersError>;

/** What `complete` sends: instructions, and the text they apply to. */
type Completion = {
	/** The system message: what to do with `text`. */
	instructions: string;
	/** The user message, alone, so nothing else in it reads as text to change. */
	text: string;
	/** How long the server may take before the request is given up. */
	timeoutMs: number;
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
 * its absolute path. Rust reads it in `audio.rs`, so the page never holds
 * the audio.
 */
export type AudioSource =
	| { kind: 'recording'; id: string }
	| { kind: 'file'; path: string };

/**
 * Whether `cause` is the error a command rejected with. Tauri rejects a
 * command with the error it serialized; an IPC failure arrives as a string.
 */
function isServerError(cause: unknown): cause is ServerError {
	return (
		typeof cause === 'object' &&
		cause !== null &&
		'name' in cause &&
		'message' in cause
	);
}

const asked = <T>(command: string, args: Record<string, unknown>) =>
	tryAsync({
		try: () => invoke<T>(command, args),
		catch: (cause) =>
			isServerError(cause) ? Err(cause) : ServersError.Failed({ cause }),
	});

export const servers = {
	transcribe: (
		source: AudioSource,
		{ baseUrl, model }: Server,
		{ prompt, language }: TranscriptionHints,
	) =>
		asked<string>('transcribe', {
			source,
			baseUrl,
			model,
			prompt: prompt ?? null,
			language: language ?? null,
		}),

	complete: (
		{ baseUrl, model }: Server,
		{ instructions, text, timeoutMs }: Completion,
	) =>
		asked<string>('complete', {
			baseUrl,
			model,
			instructions,
			text,
			timeoutMs,
		}),

	setKey: (baseUrl: string, key: string) =>
		tryAsync({
			try: () => invoke<void>('key_set', { baseUrl, key }),
			catch: (cause) => ServersError.KeyFailed({ cause }),
		}),

	hasKey: (baseUrl: string) =>
		tryAsync({
			try: () => invoke<boolean>('key_exists', { baseUrl }),
			catch: (cause) => ServersError.KeyFailed({ cause }),
		}),
};
