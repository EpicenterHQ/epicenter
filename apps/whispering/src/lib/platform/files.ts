/**
 * `Files` on the desktop: the app's local data directory, which `main.rs`
 * allows in the file system scope and nothing outside it.
 *
 * Listing, writing and removing go through `tauri-plugin-fs`. Reading goes
 * through the app's own `files_read` command (`files.rs`), which reads every
 * path asked for in one call: a person can have 15,000 notes, and one call
 * each would be 15,000 round trips. A write goes to `<path>.tmp` beside the
 * file and is renamed over it, so a crash mid-write leaves the old file
 * whole; a listing never shows the `.tmp`, whose name has two extensions.
 */
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { appLocalDataDir, join } from '@tauri-apps/api/path';
import {
	BaseDirectory,
	exists,
	mkdir,
	readDir,
	remove,
	rename,
	writeFile,
} from '@tauri-apps/plugin-fs';
import { extractErrorMessage } from 'wellcrafted/error';
import { Err, Ok, type Result } from 'wellcrafted/result';

/** `Refused`: the path is not a plain path in the folder. `Io`: the storage failed. */
type FilesError = {
	readonly name: 'Refused' | 'Io';
	readonly message: string;
};

const refused = (message: string) =>
	Err<FilesError>({ name: 'Refused', message });
const failed = (message: string) => Err<FilesError>({ name: 'Io', message });

/** A directory's name: letters, digits, `-` and `_`. */
const SEGMENT = /^[A-Za-z0-9_-]+$/;
/** A file's name: a directory's name, then at most one extension. */
const NAME = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?$/;

/** Whether `name` is a plain file name, as a listing shows it. A temporary `<name>.md.tmp` is not. */
const isPlainName = (name: string) => NAME.test(name);

/**
 * The segments of `path` when it is a plain path in the folder: each segment
 * letters, digits, `-` and `_`, and a file's may end in one extension. No
 * segment starts with a dot, so `..`, a hidden file and an absolute path are
 * refused. A directory (`directory: true`) has no extension, and `''` is the
 * folder itself.
 */
function checkPath(
	path: string,
	{ directory = false }: { directory?: boolean } = {},
): Result<string[], FilesError> {
	if (path === '')
		return directory ? Ok([]) : refused('An empty path names no file.');
	const segments = path.split('/');
	const last = segments.length - 1;
	for (const [index, segment] of segments.entries()) {
		const plain =
			index === last && !directory ? NAME.test(segment) : SEGMENT.test(segment);
		if (!plain)
			return refused(
				`"${path}" is not a plain path in the folder: each part is letters, digits, "-" and "_", and only a file's name ends in one extension.`,
			);
	}
	return Ok(segments);
}

/** `contents` as bytes. */
const toBytes = (contents: string | Uint8Array) =>
	typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;

const baseDir = BaseDirectory.AppLocalData;

/** Run `work` on `path` once it is checked, answering what failed as `Io`. */
async function io<T>(
	what: string,
	path: string,
	work: (segments: string[]) => Promise<T>,
	{ directory = false } = {},
): Promise<Result<T, FilesError>> {
	const checked = checkPath(path, { directory });
	if (checked.error) return checked;
	try {
		return Ok(await work(checked.data));
	} catch (cause) {
		return failed(
			`Could not ${what} ${path || 'the folder'}: ${extractErrorMessage(cause)}`,
		);
	}
}

export const files = {
	list: (dir: string) =>
		io(
			'list',
			dir,
			async () => {
				if (dir && !(await exists(dir, { baseDir }))) return [];
				const entries = await readDir(dir, { baseDir });
				return entries
					.filter((entry) => entry.isFile && isPlainName(entry.name))
					.map((entry) => entry.name)
					.sort();
			},
			{ directory: true },
		),

	async readMany(paths: readonly string[]) {
		for (const path of paths) {
			const checked = checkPath(path);
			if (checked.error) return checked;
		}
		try {
			const read = await invoke<Record<string, string>>('files_read', {
				paths,
			});
			return Ok(new Map(Object.entries(read)));
		} catch (cause) {
			return failed(`Could not read the files: ${extractErrorMessage(cause)}`);
		}
	},

	write: (path: string, contents: string | Uint8Array) =>
		io('write', path, async (segments) => {
			const parent = segments.slice(0, -1).join('/');
			if (parent) await mkdir(parent, { baseDir, recursive: true });
			const temporary = `${path}.tmp`;
			await writeFile(temporary, toBytes(contents), { baseDir });
			await rename(temporary, path, {
				oldPathBaseDir: baseDir,
				newPathBaseDir: baseDir,
			});
			return undefined;
		}),

	remove: (path: string) =>
		io('remove', path, async () => {
			if (await exists(path, { baseDir })) await remove(path, { baseDir });
			return undefined;
		}),

	// Tauri's asset protocol streams the file and seeks without reading it
	// all; `main.rs` lets it read `recordings/` and nothing else.
	url: (path: string) =>
		io('find', path, async (segments) =>
			convertFileSrc(await join(await appLocalDataDir(), ...segments)),
		),

	size: (dir: string) =>
		io('measure', dir, () => invoke<number>('files_size', { dir }), {
			directory: true,
		}),

	async reveal() {
		try {
			await invoke('files_reveal');
			return Ok(undefined);
		} catch (cause) {
			return failed(extractErrorMessage(cause));
		}
	},
};
