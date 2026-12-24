/** Synchronous file operations for atomic replacement within a single host. */
import { randomUUID } from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	renameSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { privateRoot } from './paths.js';

/** What `run` returns, or `undefined` when it finds no file there. */
function unlessMissing<T>(run: () => T) {
	try {
		return run();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
		throw error;
	}
}

/**
 * Make `home`'s `.epicenter/` ready: there, readable by its owner alone
 * (0700), with a `.gitignore` that keeps it out of Git whatever the root
 * `.gitignore` says, and with `tmp/` for writes in progress.
 */
export function prepareEpicenter(home: string) {
	const root = privateRoot(home);
	const tmp = join(root, 'tmp');
	mkdirSync(tmp, { recursive: true });
	chmodSync(root, 0o700);
	const ignore = join(root, '.gitignore');
	if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
	return { root, tmp };
}

/**
 * Replace the file at `path` all at once, making its folder, so a reader or a
 * crash never finds half a file. Node's `writeFileSync` can leave one.
 *
 * ```ts
 * replaceFile(join(state, 'settings.md'), text);
 * ```
 *
 * The bytes wait in `temp`, which must be on the same disk as `path`.
 */
export function replaceFile(
	path: string,
	content: string | Uint8Array,
	temp = join(dirname(path), '.tmp'),
) {
	replaceWithMode(path, content, temp, 0o666);
}

/** Stage the replacement with the record's permissions before it becomes visible. */
export function replaceWithMode(
	path: string,
	content: string | Uint8Array,
	temp: string,
	mode: number,
) {
	mkdirSync(temp, { recursive: true });
	mkdirSync(dirname(path), { recursive: true });
	const held = join(temp, randomUUID());
	try {
		writeFileSync(held, content, { mode });
		renameSync(held, path);
	} catch (error) {
		rmSync(held, { force: true });
		throw error;
	}
}

/** Delete the file at `path`, answering whether there was one. */
export const removeFile = (path: string) =>
	unlessMissing(() => {
		unlinkSync(path);
		return true;
	}) ?? false;
