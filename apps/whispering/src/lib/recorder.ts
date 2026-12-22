/**
 * A microphone's level in the desktop app, from the native recorder
 * plugin (`tauri-plugin-epicenter-recorder`). Recording itself is Rust's
 * (`microphone.rs`).
 */
import { commands, type RecordingSignal } from '@epicenter/recorder/native';
import { Channel } from '@tauri-apps/api/core';

/** A channel that hands each level the recorder sends to `onLevel`. */
function levelChannel(onLevel: (level: number) => void) {
	const channel = new Channel<RecordingSignal>();
	channel.onmessage = (signal) => {
		if (signal.kind === 'level') onLevel(signal.level ?? 0);
	};
	return channel;
}

export const recorder = {
	/**
	 * Open `device` to hear its level on `onLevel`, recording nothing.
	 * Answers the function that closes it.
	 */
	async meter(device: string | null, onLevel: (level: number) => void) {
		const { data: id, error: openError } = await commands.openMeter(
			device,
			levelChannel(onLevel),
		);
		if (openError !== null) return { data: null, error: openError };
		return {
			data: () => void commands.closeMeter(id).catch(() => {}),
			error: null,
		};
	},
};
