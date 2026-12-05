/**
 * The app's local data directory, as the page may ask about it: where a
 * recording's audio plays from, how much a directory holds, and showing
 * the folder. Rust alone reads and writes the files (`files.rs`).
 */
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { appLocalDataDir, join } from '@tauri-apps/api/path';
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
