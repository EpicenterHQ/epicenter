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
			{ lane: 'view', describe: () => 'Undo' },
		);
	} else if (undoStack.length === 0 && detachUndoKey) {
		detachUndoKey();
		detachUndoKey = null;
	}
}

/**
 * Offer Undo (or Retry on error) for `UNDO_MS`, wired 1:1 to `Z`.
 * Clicking the action button, pressing `Z`, or letting the toast close all
 * consume and unregister it so the toast and `Z` never drift apart.
 */
export function offerUndo(
	message: string,
	undo: () => unknown,
	description?: string,
	options?: { error?: boolean; label?: string },
) {
	let done = false;
	const remove = () => {
		const index = undoStack.indexOf(entry);
		if (index !== -1) undoStack.splice(index, 1);
		syncUndoBinding();
	};
	const runOnce = () => {
		if (done) return;
		done = true;
		remove();
		toast.dismiss(toastId);
		undo();
	};
	const entry: UndoEntry = { run: runOnce };
	const show = options?.error ? toast.error : toast;
	const toastId = show(message, {
		description,
		duration: UNDO_MS,
		action: { label: options?.label ?? 'Undo', onClick: runOnce },
		onAutoClose: () => {
			done = true;
			remove();
		},
		onDismiss: () => {
			done = true;
			remove();
		},
	});
	undoStack.push(entry);
	syncUndoBinding();
	return toastId;
}
