/**
 * A synced document on this computer, one SQLite file with one
 * table of Yjs updates. Opening applies every row, lets the caller fill a
 * document that had none, and squashes the rows into one in a transaction,
 * so a crash leaves either the old rows or the new one. Every change after
 * is appended as a row. Backup periodically squashes long runs of changes.
 *
 * One connection holds a store, from open to close, in any process: SQLite's
 * exclusive locking refuses every other. Two opens would hold two documents
 * in memory that each take their own changes and drift apart, and a second
 * open's squash would delete rows the first appended after it read.
 */
import { Database, SQLiteError } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import {
	type Approval,
	DocumentError,
	documentErrors,
} from '@epicenter/browser/internal/document';
import * as Y from '@y/y';

const UPDATES_PER_COMPACTION = 1024;

/**
 * Open the document stored at `path`. `fill` runs before anything is
 * written, with whether the store had no rows, so a document rebuilt from
 * elsewhere is stored only once it is whole; when `fill` throws, nothing is
 * written and the path can be opened again.
 */
export async function openStored(
	path: string,
	fill: (doc: Y.Doc, empty: boolean) => void | Promise<void> = () => {},
) {
	mkdirSync(dirname(path), { recursive: true });
	const db = new Database(path, { create: true });
	try {
		// Before the first read, so the lock is held from it until close.
		db.run('PRAGMA locking_mode = EXCLUSIVE');
		db.run('PRAGMA journal_mode = WAL');
		db.run(
			'CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY, bytes BLOB NOT NULL)',
		);
		db.run(
			'CREATE TABLE IF NOT EXISTS device (id INTEGER PRIMARY KEY, destination TEXT NOT NULL, revision TEXT NOT NULL)',
		);
		const rows = db
			.query<{ bytes: Uint8Array }, []>('SELECT bytes FROM updates ORDER BY id')
			.all();
		const doc = new Y.Doc();
		doc.transact(() => {
			for (const { bytes } of rows) Y.applyUpdateV2(doc, bytes);
		});
		await fill(doc, rows.length === 0);

		const squash = db.transaction(() => {
			db.run('DELETE FROM updates');
			db.run('INSERT INTO updates (bytes) VALUES (?)', [
				Y.encodeStateAsUpdateV2(doc),
			]);
		});
		squash();
		let updates = 0;
		const append = db.prepare('INSERT INTO updates (bytes) VALUES (?)');
		let failed = false;
		const keep = (update: Uint8Array) => {
			try {
				append.run(update);
				updates++;
			} catch (cause) {
				// The change is already in memory. Never sync it as a durable edit.
				failed = true;
				throw new DocumentError(documentErrors.StorageFailed().error, {
					cause,
				});
			}
		};
		doc.on('updateV2', keep);

		return {
			approval: {
				async read() {
					return (
						db
							.query<Approval, []>(
								'SELECT destination,revision FROM device WHERE id=1',
							)
							.get() ?? undefined
					);
				},
				async write({ destination, revision }: Approval) {
					db.run('INSERT OR REPLACE INTO device VALUES (1,?,?)', [
						destination,
						revision,
					]);
					return true;
				},
			},
			doc,
			get storageFailed() {
				return failed;
			},
			/** Keep the same Yjs document and clocks. A failed transaction leaves the log ready to retry. */
			compactIfNeeded() {
				if (updates < UPDATES_PER_COMPACTION) return;
				squash();
				updates = 0;
			},
			/** Stop storing changes and release the path. */
			close() {
				doc.off('updateV2', keep);
				// A statement left open keeps the connection, and with it the lock.
				append.finalize();
				db.close();
			},
		};
	} catch (cause) {
		db.close();
		if (cause instanceof SQLiteError && cause.code === 'SQLITE_BUSY')
			throw new DocumentError(
				documentErrors.StorageBusy(
					`${path} is already open: share the open document or close it before reopening`,
				).error,
				{ cause },
			);
		throw cause;
	}
}
