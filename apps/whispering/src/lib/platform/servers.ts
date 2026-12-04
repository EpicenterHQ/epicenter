/**
 * A server's API key in the desktop app, through the app's own commands
 * (`keys.rs`). Rust keeps the key in the Keychain and reads it when the
 * worker asks the server (`worker.rs`); the page sets one or asks whether
 * one is kept, and never reads it back.
 */
import { invoke } from '@tauri-apps/api/core';
import {
	defineErrors,
	extractErrorMessage,
	type InferErrors,
} from 'wellcrafted/error';
import { tryAsync } from 'wellcrafted/result';

const ServersError = defineErrors({
	KeyFailed: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
		cause,
	}),
});
export type ServersError = InferErrors<typeof ServersError>;

export const servers = {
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
