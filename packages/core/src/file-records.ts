import { randomUUID } from 'node:crypto';
import {
	lstat,
	open,
	readFile,
	rename,
	stat as inspect,
	unlink,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { validRecordKey } from './cloud-http.js';
import type { SourceStore } from './record-store.js';
import { check, limit, validateProposal } from './record-text.js';

async function read(path: string) {
	const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return null;
		throw error;
	});
	if (!stat) {
		// A missing mount or configuration directory is a storage failure.
		if (!(await inspect(dirname(path))).isDirectory())
			throw Error('Expected a record directory.');
		return null;
	}
	if (!stat.isFile() || stat.size > limit)
		throw Error('Expected a regular record file up to 256 KiB.');
	const source = new TextDecoder('utf-8', {
		fatal: true,
		ignoreBOM: true,
	}).decode(await readFile(path));
	check(source);
	return { source, mode: stat.mode & 0o777 };
}

async function replace(path: string, source: string, mode: number) {
	const tmp = join(dirname(path), '.records-' + randomUUID());
	const file = await open(tmp, 'wx', mode);
	try {
		try {
			await file.writeFile(source);
			await file.sync();
		} finally {
			await file.close();
		}
		await rename(tmp, path);
	} catch (error) {
		await unlink(tmp).catch(() => {});
		throw error;
	}
}

/**
 * A fixed collection in trusted, existing directories. All writers and
 * adapters for these files must share the same exclusive reservation.
 * The host owns authorization and must never pass request paths here.
 */
export function fileRecords(
	files: Readonly<Record<string, string>>,
	withLock: <T>(run: () => Promise<T>) => Promise<T>,
): SourceStore {
	const paths = new Map<string, string>();
	const used = new Set<string>();
	for (const [key, file] of Object.entries(files)) {
		const path = resolve(file);
		if (!validRecordKey(key) || !basename(path) || !file || used.has(path))
			throw Error('Expected distinct files and valid record keys.');
		paths.set(key, path);
		used.add(path);
	}
	function lookup(key: string) {
		const path = paths.get(key);
		if (!path) throw Error('Unknown record key.');
		return path;
	}
	return {
		async get(key) {
			const path = lookup(key);
			return withLock(async () => (await read(path))?.source ?? null);
		},
		async entries() {
			return withLock(async () => {
				const rows: [string, string][] = [];
				for (const [key, path] of paths) {
					const current = await read(path);
					if (current) rows.push([key, current.source]);
				}
				return rows.sort(([a], [b]) =>
					Buffer.compare(Buffer.from(a), Buffer.from(b)),
				);
			});
		},
		async apply(key, { base, next }) {
			const path = lookup(key);
			validateProposal(base, next);
			return withLock(async () => {
				const saved = await read(path);
				const current = saved?.source ?? null;
				if (current === next) return { ok: true };
				if (current !== base) return { ok: false, current };
				if (next === null) await unlink(path);
				else {
					check(next);
					await replace(path, next, saved?.mode ?? 0o600);
				}
				return { ok: true };
			});
		},
	};
}
