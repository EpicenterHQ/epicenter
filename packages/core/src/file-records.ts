import { randomUUID } from 'node:crypto';
import {
	lstat,
	open,
	readdir,
	readFile,
	rename,
	stat as inspect,
	unlink,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { validRecordKey } from './cloud-http.js';
import { nameSlot, validKey } from './document/shape.js';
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
 * A fixed mapping or one trusted directory of Markdown files. All writers and
 * adapters for these files must share the same exclusive reservation.
 * The host owns authorization and must never pass request paths here.
 */
export function fileRecords(
	files: Readonly<Record<string, string>> | string,
	withLock: <T>(run: () => Promise<T>) => Promise<T>,
): SourceStore & {
	accepts(key: string): boolean;
	page(
		cursor?: string,
		limit?: number,
	): Promise<{
		records: { key: string; source: string }[];
		nextCursor: string | null;
	}>;
} {
	const paths = new Map<string, string>();
	const used = new Set<string>();
	const directory = typeof files === 'string' ? resolve(files) : undefined;
	for (const [key, file] of Object.entries(directory ? {} : files)) {
		const path = resolve(file);
		if (!validRecordKey(key) || !basename(path) || !file || used.has(path))
			throw Error('Expected distinct files and valid record keys.');
		paths.set(key, path);
		used.add(path);
	}
	function accepts(key: string) {
		return directory ? validKey(key) && nameSlot(key) === key : paths.has(key);
	}
	function lookup(key: string) {
		if (directory) {
			// Use one canonical spelling across case-insensitive filesystems.
			if (!accepts(key)) throw Error('Expected a lowercase NFC filename stem.');
			return join(directory, key + '.md');
		}
		const path = paths.get(key);
		if (!path) throw Error('Unknown record key.');
		return path;
	}
	// Page by ordered key, not by position: a deleted cursor still works.
	// Read at most one page of file contents while holding the reservation.
	async function rows(cursor?: string, count = Infinity) {
		const keys = directory
			? (await readdir(directory))
					.filter((file) => file.endsWith('.md'))
					.map((file) => file.slice(0, -3))
			: [...paths.keys()];
		const compare = (a: string, b: string) =>
			Buffer.compare(Buffer.from(a), Buffer.from(b));
		const result: [string, string][] = [];
		for (const key of keys.sort(compare)) {
			if (cursor !== undefined && compare(key, cursor) <= 0) continue;
			const current = await read(lookup(key));
			if (current) result.push([key, current.source]);
			if (result.length === count) break;
		}
		return result;
	}
	return {
		accepts,
		async page(cursor, limit = 32) {
			const size = Math.min(32, Math.max(1, Math.trunc(limit) || 32));
			return withLock(async () => {
				const items = await rows(cursor, size + 1);
				const records = items
					.slice(0, size)
					.map(([key, source]) => ({ key, source }));
				return {
					records,
					nextCursor: items.length > size ? records[size - 1]!.key : null,
				};
			});
		},
		async get(key) {
			const path = lookup(key);
			return withLock(async () => (await read(path))?.source ?? null);
		},
		entries: () => withLock(() => rows()),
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
					if (current === null) return { ok: true, created: true };
				}
				return { ok: true };
			});
		},
	};
}
