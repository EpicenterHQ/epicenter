import { Database, SQLiteError } from 'bun:sqlite';
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import {
	complete,
	documentErrors,
	validName,
	yjsPool,
} from '@epicenter/core/adapter';
import { type Connection, database, sql } from '@epicenter/core/database';
import type {
	DocumentReference,
	DocumentSchema,
	Fields,
	Records,
	RecordValues,
	SaveState,
} from '@epicenter/core/document';
import { fileRecords } from '@epicenter/core/files';
import { Ok } from 'wellcrafted/result';

import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

function backing(store: Awaited<ReturnType<typeof openStored>>) {
	let closed = false;
	return {
		doc: store.doc,
		destination: store.destination,
		get storageFailed() {
			return closed || store.storageFailed;
		},
		retrySave: store.retrySave,
		onSaveStateChange(listener: (state: SaveState) => void) {
			return store.onStorageChange(() =>
				listener(
					store.storageFailed
						? { status: 'failed', error: documentErrors.StorageFailed().error }
						: { status: 'saved' },
				),
			);
		},
		async committed() {
			store.compactIfNeeded();
		},
		close() {
			if (closed) return;
			closed = true;
			try {
				store.close();
			} finally {
				store.doc.destroy();
			}
		},
	};
}

const busy = (cause: unknown) =>
	cause instanceof Error &&
	cause.cause instanceof SQLiteError &&
	cause.cause.code === 'SQLITE_BUSY';
// Serialize SDK writes in this process. A SQLite reservation also protects
// the read/compare/rename sequence from a second Bun process.
const writing = new Map<string, Promise<void>>();
async function reserved<T>(directory: string, run: () => Promise<T>) {
	const turn = Promise.withResolvers<void>();
	const before = writing.get(directory);
	writing.set(directory, turn.promise);
	try {
		await before;
		mkdirSync(directory, { recursive: true });
		const db = new Database(join(directory, '.lock.sqlite'), { create: true });
		try {
			db.run('BEGIN IMMEDIATE');
			return await run();
		} finally {
			db.close();
		}
	} finally {
		turn.resolve();
		if (writing.get(directory) === turn.promise) writing.delete(directory);
	}
}

// Resolve aliases even when the last few directories aren't created yet.
// Constructing a reference must not create the store.
function canonical(directory: string) {
	const path = resolve(directory);
	for (let parent = path; ; parent = dirname(parent)) {
		try {
			return resolve(realpathSync.native(parent), relative(parent, path));
		} catch (error) {
			// Leave inaccessible paths to open(), which reports a Result.
			if (
				(error as NodeJS.ErrnoException).code !== 'ENOENT' ||
				parent === dirname(parent)
			)
				return path;
		}
	}
}

const pools = new Map<string, ReturnType<typeof yjsPool>>();
function poolFor(directory: string) {
	const folder = canonical(directory);
	let pool = pools.get(folder);
	if (!pool) {
		pool = yjsPool(
			async (name) =>
				backing(
					await openStored(join(folder, `${name}.sqlite`), complete, name),
				),
			busy,
		);
		pools.set(folder, pool);
	}
	return pool;
}

type Options = { directory?: string };
const defaultDirectory = '.epicenter/documents';

export function document(
	name: string,
	schema?: undefined,
	options?: Options,
): DocumentReference;
export function document<S extends DocumentSchema>(
	name: string,
	schema: S,
	options?: Options,
): DocumentReference<S>;
export function document(
	name: string,
	schema: DocumentSchema = {},
	{ directory = defaultDirectory }: Options = {},
) {
	return poolFor(directory).document(name, schema);
}

export async function documents({
	directory = defaultDirectory,
}: Options = {}) {
	const folder = resolve(directory);
	try {
		return Ok(
			readdirSync(folder, {
				withFileTypes: true,
			})
				.flatMap((entry) => {
					if (!entry.isFile() || !entry.name.endsWith('.sqlite')) return [];
					const name = entry.name.slice(0, -7);
					return validName(name) ? [name] : [];
				})
				.sort(),
		);
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
			return Ok([] as string[]);
		return documentErrors.DiscoveryUnavailable();
	}
}

export function markdown(directory: string): Records;
export function markdown<const F extends Fields>(
	directory: string,
	fields: F,
): Records<RecordValues<F>>;
export function markdown(directory: string, fields?: Fields) {
	const folder = canonical(directory);
	const lock = <T>(run: () => Promise<T>) => reserved(folder, run);
	return fields ? fileRecords(folder, lock, fields) : fileRecords(folder, lock);
}

export function localFor(home: string) {
	const root = resolve(home, '.epicenter');
	const directory = join(root, 'documents');
	function records(name: string): Records;
	function records<const F extends Fields>(
		name: string,
		fields: F,
	): Records<RecordValues<F>>;
	function records(name: string, fields?: Fields) {
		if (!validName(name)) throw Error('Invalid collection name.');
		const folder = join(root, 'records', name);
		return fields ? markdown(folder, fields) : markdown(folder);
	}
	const files = bunLocal(join(root, 'sqlite'));
	return {
		document: poolFor(directory).document,
		records,
		documents: () => documents({ directory }),
		sqlite(name: string): ReturnType<typeof sql<Connection>> {
			return sql(() => database(files.sqlite(name)));
		},
	};
}
export const local = localFor(process.cwd());
