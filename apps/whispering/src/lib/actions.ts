import type { Microphone, WindowPress } from './bindings.gen.ts';
import type { HistoryItem } from './feed.ts';
import { isBusy, type Listed } from './result.ts';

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
				id: 'stop',
				label: 'Stop recording',
				run: () => press({ kind: 'stop', id }),
			},
			cancel: {
				id: 'cancel',
				label: 'Cancel recording',
				shortcut: 'Esc',
				run: () => press({ kind: 'cancel', id }),
			},
		};
	}
	return {};
}

function ready(item: HistoryItem) {
	return !!item.text && !('note' in item && item.note && isBusy(item.note));
}

/** A row copies its own words. Only Copy latest asks Rust which recording is newest. */
export function copyCommands(
	write: (text: string, what: string) => void,
	latest: () => void,
) {
	return {
		latest(recording: Listed | undefined) {
			return {
				id: 'copy-latest',
				label: 'Copy latest transcript to clipboard',
				disabled: !recording || !ready(recording),
				run: latest,
			};
		},
		text(item: HistoryItem, selection = '') {
			const saved = 'kept' in item;
			const words = selection || item.text;
			return {
				id: (selection ? 'copy-selection:' : 'copy:') + item.id,
				label: selection
					? 'Copy selection'
					: saved
						? 'Copy saved text'
						: 'Copy transcript',
				disabled: !ready(item),
				run: () =>
					write(words, selection ? 'Selection' : saved ? 'Text' : 'Transcript'),
			};
		},
		original(recording: Listed) {
			const { note } = recording;
			if (!note?.original || isBusy(note)) return;
			const text = note.original;
			return {
				id: `copy-original:${recording.id}`,
				label: 'Copy original',
				run: () => write(text, 'Original'),
			};
		},
		selected(recordings: Listed[]) {
			const targets = recordings.filter(ready);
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
