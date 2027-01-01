/**
 * The models that transcribe on this computer: the transcription plugin's
 * model commands (`tauri-plugin-epicenter-transcription`), through its
 * generated bindings. Running one is Rust's (`local.rs`, for the worker).
 *
 * A model's file lives in the shared Hugging Face cache
 * (`~/.cache/huggingface/hub`), so every app on the computer that uses the
 * same model shares one download. Removing a model removes it for them too.
 */
import {
	commands,
	type DownloadProgress,
	type ModelInfo,
} from '@epicenter/transcription/bindings';
import { Channel } from '@tauri-apps/api/core';
import { messageOf } from 'wellcrafted/error';
import { Err, tryAsync, unwrap } from 'wellcrafted/result';

export function modelSize(model: ModelInfo) {
	return `${Math.round((model.sizeBytes ?? 0) / 1_000_000)} MB`;
}

export const local = {
	models: () =>
		tryAsync({
			try: () => commands.listModels(),
			catch: (cause) => Err(messageOf(cause)),
		}),

	download(id: string, options?: { onProgress: (share: number) => void }) {
		const progress = new Channel<DownloadProgress>(
			({ bytesReceived, totalBytes }) =>
				options?.onProgress(
					totalBytes && bytesReceived ? bytesReceived / totalBytes : 0,
				),
		);
		return commands.downloadModel(id, progress);
	},

	remove: commands.removeModel,

	reveal: (id: string) =>
		tryAsync({
			try: async () => unwrap(await commands.revealModel(id)),
			catch: (cause) => Err(messageOf(cause)),
		}),
};
