import { toast } from 'svelte-sonner';

/** How long Undo is offered after a deletion. */
export const UNDO_MS = 8_000;

/**
 * Say what was just deleted, such as `Deleted 你好`, with `description` as
 * a line under it, and offer Undo for `UNDO_MS`. The deletion has already
 * happened; `undo` puts the thing back as it was and reports its own
 * failure. The app's `Toaster` shows it and announces it politely, and
 * Alt+T moves focus to it.
 */
export function offerUndo(
	message: string,
	undo: () => void,
	description?: string,
) {
	return toast(message, {
		description,
		duration: UNDO_MS,
		action: { label: 'Undo', onClick: () => undo() },
	});
}
