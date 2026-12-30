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

import { claimDestination, type Store } from '@epicenter/core/adapter';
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
		const rows = db
			.query<{ bytes: Uint8Array }, []>('SELECT bytes FROM updates ORDER BY id')
			.all();
		const doc = new Y.Doc();
		doc.transact(() => {
			for (const { bytes } of rows) Y.applyUpdateV2(doc, bytes);
		});
		// A single snapshot needs no rewrite unless the host edited it.
		// A deletion can change history without advancing a state vector.
		let needsSnapshot = rows.length !== 1;
		const changed = () => {
			needsSnapshot = true;
		};
		doc.on('updateV2', changed);
		try {
			await fill(doc, rows.length === 0);
		} finally {
			doc.off('updateV2', changed);
		}

		// Only a brand new document may claim a destination. Never synthesize
		// missing ownership metadata for an existing snapshot.
		const squash = db.transaction(() => {
			if (
				!rows.length &&
				!db.query("SELECT 1 FROM sqlite_master WHERE name='metadata'").get()
			) {
				db.run(
					'CREATE TABLE metadata (id INTEGER PRIMARY KEY CHECK (id = 1), destination TEXT)',
				);
				db.run('INSERT INTO metadata VALUES (1, NULL)');
			}
			db.run('DELETE FROM updates');
			db.run('INSERT INTO updates (bytes) VALUES (?)', [
				Y.encodeStateAsUpdateV2(doc),
			]);
		});
		if (needsSnapshot) squash();
		let updates = 0;
		const append = db.prepare('INSERT INTO updates (bytes) VALUES (?)');
		let failed = false;
		const changes = new EventTarget();
		const keep = (update: Uint8Array) => {
			if (failed) throw Error('Retry the failed local save before editing.');
			try {
				append.run(update);
				updates++;
			} catch (cause) {
				// The change is already in memory. Never sync it as a durable edit.
				failed = true;
				changes.dispatchEvent(new Event('change'));
				throw cause;
			}
		};
		doc.on('updateV2', keep);

		const destination: NonNullable<Store['destination']> = async (
			target,
			action,
		) => {
			if (failed) throw Error('Storage unavailable');
			const row = db
				.query<{ destination: string | null }, []>(
					'SELECT destination FROM metadata WHERE id = 1',
				)
				.get();
			const prior = row?.destination;
			return claimDestination(
				typeof prior === 'string' ? JSON.parse(prior) : prior,
				target,
				action,
				(value) =>
					db.run('UPDATE metadata SET destination = ? WHERE id = 1', [
						JSON.stringify(value),
					]),
			);
		};
		return {
			doc,
			destination,
			get storageFailed() {
				return failed;
			},
			onStorageChange(listener: () => void) {
				changes.addEventListener('change', listener);
				return () => changes.removeEventListener('change', listener);
			},
			retrySave() {
				if (!failed) return;
				// The exclusive SQLite connection still owns this file. Replace
				// the entire log atomically, including the rejected edit.
				squash();
				updates = 0;
				failed = false;
				changes.dispatchEvent(new Event('change'));
			},
			/** Keep the same Yjs document and clocks. A failed transaction leaves the log ready to retry. */
			compactIfNeeded() {
				if (failed)
					throw Error('Retry the failed local save before compacting.');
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
			throw new Error(
				`${path} is already open: share the open document or close it before reopening`,
				{ cause },
			);
		throw cause;
	}
}
