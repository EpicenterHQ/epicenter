/**
 * Servers in the desktop app, through its own commands (`servers.rs`,
 * `keys.rs`). Rust reads the audio and the dictionary, keeps the API key in
 * the Keychain and talks to the server; the page passes what to send and
 * the server's address, and never holds the key.
 */
import { invoke } from '@tauri-apps/api/core';
import {
	defineErrors,
	extractErrorMessage,
	type InferErrors,
} from 'wellcrafted/error';
import { Err, tryAsync } from 'wellcrafted/result';
import type { Server } from '../transcription-server.ts';
import type { Transcript } from './bindings.gen.ts';
import { isCommandError } from './command-error.ts';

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

/**
 * Audio to transcribe: a saved recording, by its id, or any audio file, by
 * its absolute path. Rust reads it in `audio.rs`, so the page never holds
 * the audio.
 */
export type AudioSource =
	| { kind: 'recording'; id: string }
	| { kind: 'file'; path: string };

const asked = <T>(command: string, args: Record<string, unknown>) =>
	tryAsync({
		try: () => invoke<T>(command, args),
		catch: (cause) =>
			isCommandError<ServerError>(cause)
				? Err(cause)
				: ServersError.Failed({ cause }),
	});

export const servers = {
	/**
	 * What the server hears in `source`, with the dictionary applied.
	 * `language` is the language spoken, as a two-letter code; left out to
	 * have it detected.
	 */
	transcribe: (
		source: AudioSource,
		{ baseUrl, model }: Server,
		language?: string,
	) =>
		asked<Transcript>('transcribe', {
			source,
			baseUrl,
			model,
			language: language ?? null,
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
