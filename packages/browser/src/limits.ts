/** Applies to both a single incoming update and the merged Cloud replica. */
export const documentLimit = 4 * 1024 * 1024;
export const encodedLimit = 4 * Math.ceil(documentLimit / 3);
export const documentTooLarge =
	'Sync paused. The combined document exceeds 4 MiB including history. Export your local copy, shorten large entries and sync again. If needed, copy fewer entries into a new document.';
