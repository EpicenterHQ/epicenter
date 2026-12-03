/** Rust pauses the active media sessions for a take. Resume plays only those sessions. */
import { invoke } from '@tauri-apps/api/core';

export const media = {
	pause: () => invoke<string[]>('pause_playback').catch(() => []),
	resume: (paused: string[]) =>
		invoke<void>('resume_playback', { sessions: paused }).catch(() => {}),
};
