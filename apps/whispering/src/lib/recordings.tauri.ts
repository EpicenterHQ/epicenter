import { convertFileSrc } from '@tauri-apps/api/core';
import { appLocalDataDir, join } from '@tauri-apps/api/path';

import { commands } from './bindings.gen.ts';

// Rust owns the library even with no window. Never open a second SQLite
// connection in the webview to finish, edit or delete a native recording.
export const nativeRecordings = {
	desktop: true as const,
	canTranscribe: true,
	list: () => commands.recordingsList(),
	correct: (id: string, base: string, text: string) =>
		commands.recordingCorrect(id, base, text),
	remove: (id: string) => commands.recordingDelete(id),
	transcribe: (id: string) => commands.recordingTranscribe(id),
	copyLatest: () => commands.recordingCopyLatest(),
	reveal: (id: string, hasTranscript: boolean) =>
		commands.recordingReveal(id, hasTranscript),
	async playback(id: string) {
		const path = await join(
			await appLocalDataDir(),
			'recordings',
			`${id}.webm`,
		);
		return { url: convertFileSrc(path), release() {} };
	},
	async openFolder() {
		const { error } = await commands.filesReveal('current');
		if (error !== null) throw new Error(error);
	},
};
