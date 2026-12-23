import { defineErrors, messageOf } from 'wellcrafted/error';
import { Ok, trySync } from 'wellcrafted/result';

import type {
	Connection as Driver,
	Params,
	Row,
	Sqlite as Transaction,
} from './sqlite.js';

const errors = defineErrors({
	SqliteFailed: (cause: unknown) => ({ message: messageOf(cause) }),
});

export function sql<T>(run: () => T) {
	return trySync({ try: run, catch: errors.SqliteFailed });
}

export async function openSql<T>(run: () => Promise<T>) {
	try {
		return Ok(await run());
	} catch (cause) {
		return errors.SqliteFailed(cause);
	}
}

/** The driver throws inside a transaction so SQLite rolls back before we return the error. */
export function database(db: Driver) {
	return {
		exec(query: string) {
			return sql(() => db.exec(query));
		},
		run(query: string, params?: Params) {
			return sql(() => db.run(query, params));
		},
		get<T = Row>(query: string, params?: Params) {
			return sql(() => db.get<T>(query, params));
		},
		all<T = Row>(query: string, params?: Params) {
			return sql(() => db.all<T>(query, params));
		},
		transaction<T>(
			work: (tx: Transaction) => T extends PromiseLike<unknown> ? never : T,
		) {
			return sql(() => db.transaction<T>(() => work(db)));
		},
		close() {
			return sql(() => db.close());
		},
	};
}
export type Connection = ReturnType<typeof database>;
export type Sqlite = Omit<Connection, 'close'>;
export type { Transaction };
