import { toast } from 'svelte-sonner';
import { defaultKeyboard } from './keyboard.js';

/** How long Undo is offered after a deletion. */
export const UNDO_MS = 8_000;

interface UndoEntry {
	id: number;
	run: () => void;
}

const undoStack: UndoEntry[] = [];
let nextUndoId = 1;
let detachUndoKey: (() => void) | null = null;

function syncUndoBinding() {
	if (undoStack.length > 0 && !detachUndoKey) {
		detachUndoKey = defaultKeyboard.register(
			{
				z: () => {
					const last = undoStack.pop();
					syncUndoBinding();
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
 * Say what was just deleted or archived, such as `Deleted 你好`, with `description` as
 * a line under it, and offer Undo for `UNDO_MS` (and on `Z`). The change has already
 * happened; `undo` puts the thing back as it was and reports its own failure.
 * Clicking Undo or pressing `Z` runs it at most once.
 */
export function offerUndo(
	message: string,
	undo: () => void,
	description?: string,
) {
	const id = nextUndoId++;
	let ran = false;
	const runOnce = () => {
		if (ran) return;
		ran = true;
		const index = undoStack.findIndex((entry) => entry.id === id);
		if (index !== -1) undoStack.splice(index, 1);
		syncUndoBinding();
		undo();
	};
	undoStack.push({ id, run: runOnce });
	syncUndoBinding();
	return toast(message, {
		description,
		duration: UNDO_MS,
		action: { label: 'Undo', onClick: runOnce },
	});
}
