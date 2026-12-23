import { defineErrors, messageOf } from 'wellcrafted/error';
import { isResult, Ok, trySync, type Result } from 'wellcrafted/result';

import { requireSync } from './sqlite.js';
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

type Outcome<T> = T extends Result<unknown, unknown> ? T : Ok<T>;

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
			// SQLite rolls back only on throw. Match by identity so a driver
			// failure during rollback still surfaces as SqliteFailed.
			let rejected: object | undefined;
			try {
				requireSync(work);
				const value = db.transaction<T>(() => {
					const result = work(db);
					if (
						isResult(result) &&
						result.data === null &&
						result.error !== null
					) {
						rejected = result;
						throw result;
					}
					return result;
				});
				return (
					isResult(value) && value.error === null ? value : Ok(value)
				) as Outcome<T>;
			} catch (cause) {
				if (rejected && cause === rejected) return rejected as Outcome<T>;
				return errors.SqliteFailed(cause);
			}
		},
		close() {
			return sql(() => db.close());
		},
	};
}
export type Connection = ReturnType<typeof database>;
export type Sqlite = Omit<Connection, 'close'>;
export type { Transaction };
