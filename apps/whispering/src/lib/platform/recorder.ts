/**
 * The microphones in the desktop app, from the native recorder plugin
 * (`tauri-plugin-epicenter-recorder`): which are connected, and one's
 * level. Recording itself is Rust's (`microphone.rs`).
 */
import { commands, type RecordingSignal } from '@epicenter/recorder/native';
import { Channel } from '@tauri-apps/api/core';

export type { Input } from '@epicenter/recorder/native';

/**
 * A level above this is sound. A microphone that sends nothing louder (a
 * muted one, or one that sends digital silence, about -91 dB) is worth
 * pointing out.
 */
export const HEARD = 0.0005;

/** A channel that hands each level the recorder sends to `onLevel`. */
function levelChannel(onLevel: (level: number) => void) {
	const channel = new Channel<RecordingSignal>();
	channel.onmessage = (signal) => {
		if (signal.kind === 'level') onLevel(signal.level ?? 0);
	};
	return channel;
}

export const recorder = {
	/** The microphones connected now. Opens nothing. */
	inputs: () => commands.inputs(),

	/**
	 * Open `device` to hear its level on `onLevel`, recording nothing.
	 * Answers the function that closes it.
	 */
	async meter(device: string | null, onLevel: (level: number) => void) {
		const opened = await commands.openMeter(device, levelChannel(onLevel));
		if (opened.error) return opened;
		const id = opened.data;
		return {
			data: () => void commands.closeMeter(id).catch(() => {}),
			error: null,
		};
	},
};
