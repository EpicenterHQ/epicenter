import { SQLiteError } from 'bun:sqlite';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { SaveState } from '@epicenter/browser';
import {
	complete,
	documentErrors,
	validName,
	yjsPool,
} from '@epicenter/browser/internal/document';
import { Ok } from 'wellcrafted/result';

import { type Connection, database, sql } from '../../browser/src/database.js';
import { bunLocal } from './sql.js';
import { openStored } from './storage.js';

function backing(store: Awaited<ReturnType<typeof openStored>>) {
	let closed = false;
	return {
		doc: store.doc,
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
export function localFor(home: string) {
	const root = resolve(home, '.epicenter');
	const folder = join(root, 'documents/yjs');
	const pool = yjsPool(
		async (name) =>
			backing(await openStored(join(folder, name + '.sqlite'), complete)),
		busy,
	);
	async function documents() {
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
	const files = bunLocal(join(root, 'apps/local'));
	return {
		document: pool.document,
		documents,
		sqlite(name: string): ReturnType<typeof sql<Connection>> {
			return sql(() => database(files.sqlite(name)));
		},
	};
}
export const local = localFor(process.cwd());
