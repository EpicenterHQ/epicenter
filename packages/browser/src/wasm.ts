import {
	checkBindings,
	type Connection,
	type Params,
	type Row,
	synchronous,
	type Work,
} from '@epicenter/core/sqlite';
import init, {
	type Database,
	type PreparedStatement,
} from '@sqlite.org/sqlite-wasm';

let runtime: ReturnType<typeof init> | undefined;

export function sqliteWasm() {
	return (runtime ??= init());
}

export function wasmSqlite(db: Database) {
	// Only exec runs a script. The other methods prepare one statement, as Bun does.
	function query<T>(
		sql: string,
		params: Params,
		read: (stmt: PreparedStatement) => T,
	) {
		const stmt = db.prepare(sql);
		try {
			checkBindings(stmt.parameterCount, params);
			if (params.length) stmt.bind(params);
			return read(stmt);
		} finally {
			stmt.finalize();
		}
	}
	return {
		exec(sql) {
			db.exec(sql);
		},
		run(sql, params = []) {
			return query(sql, params, (stmt) => {
				while (stmt.step()) {
					/* drain RETURNING rows before counting writes */
				}
				return db.changes();
			});
		},
		get<T = Row>(sql: string, params: Params = []) {
			return query(sql, params, (stmt) =>
				stmt.step() ? (stmt.get(Object.create(null)) as T) : undefined,
			);
		},
		all<T = Row>(sql: string, params: Params = []) {
			return query(sql, params, (stmt) => {
				const rows: T[] = [];
				while (stmt.step()) rows.push(stmt.get(Object.create(null)) as T);
				return rows;
			});
		},
		transaction<T>(work: Work<T>) {
			return db.savepoint(() => synchronous(work));
		},
		close() {
			db.close();
		},
	} satisfies Connection;
}
