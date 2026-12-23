import { Database, type Statement } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
	checkBindings,
	type Connection,
	filename,
	type Params,
	type Row,
	synchronous,
	type Value,
	type Work,
} from '../../browser/src/sqlite.js';

// Match SQLite WASM, which returns bigint only outside the safe number range.
function normalize(row: Row) {
	for (const key of Object.keys(row)) {
		const value = row[key];
		if (typeof value === 'bigint' && Number.isSafeInteger(Number(value)))
			row[key] = Number(value);
	}
	return row;
}

/** Adapt a connection while preserving the caller's file and locking policy. */
export function bunSqlite(db: Database): Connection {
	// Bun caches statements and reuses the last bindings when called with no arguments.
	function query<T>(
		sql: string,
		params: Params,
		use: (stmt: Statement<Row, Value[]>) => T,
	) {
		const stmt = db.query<Row, Value[]>(sql);
		checkBindings(stmt.paramsCount, params);
		// Studio also uses the same cached statements directly.
		const previous = stmt.safeIntegers();
		try {
			return use(stmt.safeIntegers(true));
		} finally {
			stmt.safeIntegers(previous);
		}
	}
	return {
		exec(sql) {
			db.run(sql);
		},
		run(sql, params = []) {
			return query(sql, params, (stmt) => stmt.run(...params).changes);
		},
		get<T = Row>(sql: string, params: Params = []) {
			const row = query(sql, params, (stmt) => stmt.get(...params));
			return row ? (normalize(row) as T) : undefined;
		},
		all<T = Row>(sql: string, params: Params = []) {
			const rows = query(sql, params, (stmt) => stmt.all(...params));
			for (const row of rows) normalize(row);
			return rows as T[];
		},
		transaction<T>(work: Work<T>) {
			return db.transaction(() => synchronous(work))();
		},
		close() {
			db.close();
		},
	} satisfies Connection;
}

/** Studio also uses this opener for native statements, attachments and writer locks. */
export function openDatabase(directory: string, name: string) {
	const file = join(directory, filename(name));
	mkdirSync(directory, { recursive: true });
	return new Database(file, { create: true, strict: true });
}

export function bunLocal(directory: string) {
	const root = resolve(directory);
	return {
		sqlite(name: string): Connection {
			return bunSqlite(openDatabase(root, name));
		},
	};
}
