import { type Connection, filename } from '@epicenter/core/sqlite';

import { sqliteWasm, wasmSqlite } from './wasm.js';

// Lock creation across workers until OPFS has granted exclusive file handles.
// An empty directory has nothing to lock yet, so two first opens can otherwise
// create separate pools. In one worker SQLite reuses its pool by name.
const held = new Set<string>();

async function acquire(directory: string) {
	if (!/^[a-z][a-z0-9-]{0,127}$/.test(directory))
		throw Error('Invalid SQLite directory.');
	if (held.has(directory)) throw Error('SQLite database is already open.');
	held.add(directory);
	try {
		const name = 'epicenter-' + directory;
		const pool = await navigator.locks.request(name, async () => {
			const sqlite = await sqliteWasm();
			const options = {
				name,
				directory,
				initialCapacity: 4,
				preserveOnInitFailure: true,
				forceReinitIfPreviouslyFailed: true,
			};
			const pool = await sqlite.installOpfsSAHPoolVfs(options);
			if (pool.isPaused()) await pool.unpauseVfs();
			return pool;
		});
		return {
			pool,
			release() {
				pool.pauseVfs();
				held.delete(directory);
			},
		};
	} catch (error) {
		held.delete(directory);
		throw error;
	}
}

/** One dedicated pool per database. Mail supplies its existing per-account layout. */
export function browserLocal(directoryFor: (name: string) => string) {
	return {
		async sqlite(name: string): Promise<Connection> {
			const file = filename(name);
			const { pool, release } = await acquire(directoryFor(name));
			try {
				const db = wasmSqlite(new pool.OpfsSAHPoolDb('/' + file));
				let closed = false;
				return {
					...db,
					close() {
						if (closed) return;
						db.close();
						closed = true;
						release();
					},
				};
			} catch (error) {
				release();
				throw error;
			}
		},
		async removeSqlite(name: string) {
			const file = '/' + filename(name);
			const { pool, release } = await acquire(directoryFor(name));
			try {
				// Unlink truncates the database and journals to empty pool slots.
				// Recursive deletion also erases unrelated files and invalidates
				// paused workers' directory handles, breaking later opens.
				for (const suffix of ['', '-journal', '-wal', '-shm'])
					pool.unlink(file + suffix);
			} finally {
				release();
			}
		},
	};
}
