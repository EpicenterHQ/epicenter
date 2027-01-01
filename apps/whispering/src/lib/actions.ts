import type {
	Listed_Serialize as Listed,
	Microphone,
	WindowPress,
} from './bindings.gen.ts';
import { isBusy } from './result.ts';

// A window command keeps its displayed ID. Only the native shortcut and CLI toggle.
export function recordingCommands(
	microphone: Microphone,
	press: (intent: WindowPress) => void,
) {
	if (microphone.kind === 'idle')
		return {
			start: {
				id: 'start',
				label: 'Start recording',
				run: () => press({ kind: 'start' }),
			},
		};
	if (microphone.kind === 'listening') {
		const { id } = microphone;
		return {
			stop: {
				id: `stop:${id}`,
				label: 'Stop recording',
				run: () => press({ kind: 'stop', id }),
			},
			cancel: {
				id: `cancel:${id}`,
				label: 'Cancel recording',
				run: () => press({ kind: 'cancel', id }),
			},
		};
	}
	return {};
}

function ready(item: Listed, words = item.text) {
	return !!words && !(item.note && isBusy(item.note));
}

/** A row copies its own words. Only Copy latest asks Rust which recording is newest. */
export function copyCommands(
	write: (text: string, what: string) => void | Promise<void>,
	latest: () => void | Promise<void>,
) {
	return {
		latest: {
			id: 'copy-latest',
			label: 'Copy latest transcript to clipboard',
			run: latest,
		},
		text(item: Listed, selection = '') {
			const words = selection || item.text;
			return {
				id: (selection ? 'copy-selection:' : 'copy:') + item.id,
				label: selection ? 'Copy selection' : 'Copy transcript',
				disabled: !ready(item, words),
				run: () => write(words, selection ? 'Selection' : 'Transcript'),
			};
		},
		original(recording: Listed) {
			const { note } = recording;
			if (!note || isBusy(note) || !note.original) return;
			const text = note.original;
			return {
				id: `copy-original:${recording.id}`,
				label: 'Copy original',
				run: () => write(text, 'Original'),
			};
		},
		selected(recordings: Listed[]) {
			const targets = recordings.filter((item) => ready(item));
			const count = targets.length;
			const total = recordings.length;
			const amount = count === total ? count : `${count} of ${total}`;
			const what = amount + (total === 1 ? ' transcript' : ' transcripts');
			return {
				id: `copy-checked:${targets.map((r) => r.id).join(',')}`,
				label: count ? `Copy ${what}` : 'Copy',
				disabled: !count,
				run: () => write(targets.map((r) => r.text).join('\n\n'), what),
			};
		},
	};
}
