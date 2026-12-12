import { toast } from 'svelte-sonner';
import { defaultKeyboard } from './keyboard.js';

/** How long Undo is offered after a deletion. */
export const UNDO_MS = 8_000;

type UndoEntry = { run: () => void };

const undoStack: UndoEntry[] = [];
let detachUndoKey: (() => void) | null = null;

function syncUndoBinding() {
	if (undoStack.length > 0 && !detachUndoKey) {
		detachUndoKey = defaultKeyboard.register(
			{
				z: () => {
					const last = undoStack.at(-1);
					if (!last) return false;
					last.run();
				},
			},
			{ lane: 'screen' },
		);
	} else if (undoStack.length === 0 && detachUndoKey) {
		detachUndoKey();
		detachUndoKey = null;
	}
}

/**
 * Offer Undo for an already completed deletion, by toast or Z, for `UNDO_MS`.
 * The callback restores the record and reports its own failure. Returning false
 * or rejecting makes it retryable for another `UNDO_MS`; concurrent presses do nothing.
 */
export function offerUndo(
	message: string,
	undo: () => unknown,
	description?: string,
) {
	let running = false;
	let finished = false;
	let toastActive = true;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;

	function remove() {
		clearTimeout(retryTimer);
		const index = undoStack.indexOf(entry);
		if (index !== -1) undoStack.splice(index, 1);
		syncUndoBinding();
	}

	function expire() {
		// Dismissing the toast when execution starts must not expire a subsequent retry.
		if (running || finished) return;
		finished = true;
		remove();
	}

	function retry() {
		running = false;
		undoStack.push(entry);
		retryTimer = setTimeout(expire, UNDO_MS);
		syncUndoBinding();
	}

	async function run() {
		if (running || finished) return;
		running = true;
		toastActive = false;
		remove();
		toast.dismiss(toastId);
		try {
			if ((await undo()) === false) {
				retry();
				return;
			}
			finished = true;
			running = false;
		} catch {
			retry();
		}
	}

	const entry: UndoEntry = {
		run: () => {
			void run();
		},
	};
	const toastId = toast(message, {
		description,
		duration: UNDO_MS,
		action: { label: 'Undo', onClick: entry.run },
		onAutoClose: () => {
			if (toastActive) expire();
		},
		onDismiss: () => {
			if (toastActive) expire();
		},
	});
	undoStack.push(entry);
	syncUndoBinding();
	return toastId;
}
