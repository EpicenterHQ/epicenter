/**
 * Local transcription in the desktop app: the transcription plugin's model
 * commands (`tauri-plugin-epicenter-transcription`), through its generated
 * bindings, and the app's own `transcribe_local` (`local.rs`), which reads
 * the recording or the file, and the dictionary, in Rust.
 *
 * A model's file lives in the shared Hugging Face cache
 * (`~/.cache/huggingface/hub`), so every app on the computer that uses the
 * same model shares one download. Removing a model removes it for them too.
 */
import {
	commands,
	type DownloadProgress,
} from '@epicenter/transcription/bindings';
import { Channel, invoke } from '@tauri-apps/api/core';
import {
	defineErrors,
	extractErrorMessage,
	type InferErrors,
} from 'wellcrafted/error';
import { Err, tryAsync } from 'wellcrafted/result';
import type { Transcript } from './bindings.gen.ts';
import { isCommandError } from './command-error.ts';
import type { AudioSource } from './servers.ts';

/** A model Whispering can run here, and whether its file is downloaded. */
type LocalModel = {
	/** What `settings.json` names it by (`transcription.local.model`). */
	id: string;
	name: string;
	description: string;
	sizeBytes: number;
	/** Whether it takes the dictionary's words as hints. Whisper does; Parakeet does not. */
	supportsPrompt: boolean;
	downloaded: boolean;
};

/** Why audio got no text here, as `LocalError` in `local.rs` says it. */
export type LocalError =
	| { name: 'NoAudio'; message: string }
	| { name: 'ModelMissing'; message: string }
	| { name: 'Failed'; message: string };

const LocalFailure = defineErrors({
	/** The command failed in a way neither `LocalError` nor the model commands name. */
	Failed: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
		cause,
	}),
});
export type LocalFailure = InferErrors<typeof LocalFailure>;

/** The plugin refuses with `{ name, message }`; an IPC failure arrives as a string. */
const failed = (cause: unknown) => LocalFailure.Failed({ cause });

/** Run a model command that answers nothing; its refusal is a `Failed`. */
const act = (command: () => Promise<{ error: unknown }>) =>
	tryAsync({
		try: async () => {
			const { error } = await command();
			if (error !== null) throw error;
		},
		catch: failed,
	});

export const local = {
	models: () =>
		tryAsync({
			try: async (): Promise<LocalModel[]> =>
				(await commands.listModels()).map((model) => ({
					...model,
					sizeBytes: model.sizeBytes ?? 0,
				})),
			catch: failed,
		}),

	download(id: string, onProgress: (share: number) => void) {
		const progress = new Channel<DownloadProgress>(
			({ bytesReceived, totalBytes }) =>
				onProgress(
					totalBytes && bytesReceived ? bytesReceived / totalBytes : 0,
				),
		);
		return act(() => commands.downloadModel(id, progress));
	},

	remove: (id: string) => act(() => commands.removeModel(id)),

	reveal: (id: string) => act(() => commands.revealModel(id)),

	/**
	 * What `model` hears in `source`, with the dictionary applied.
	 * `language` is the language spoken, as a two-letter code; left out to
	 * have it detected.
	 */
	transcribe: (source: AudioSource, model: string, language?: string) =>
		tryAsync({
			try: () =>
				invoke<Transcript>('transcribe_local', {
					source,
					model,
					language: language ?? null,
				}),
			catch: (cause) =>
				isCommandError<LocalError>(cause) ? Err(cause) : failed(cause),
		}),
};
