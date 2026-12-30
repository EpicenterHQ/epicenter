/** SQL used by an app inside the process or worker that owns the connection. */
export type Value = string | number | bigint | null | Uint8Array;
export type Params = readonly Value[];
export type Row = Record<string, Value>;

export type Sqlite = {
	/** Run a SQL script without bindings. */
	exec(sql: string): void;
	/** Run one INSERT, UPDATE or DELETE and return its affected row count. */
	run(sql: string, params?: Params): number;
	get<T = Row>(sql: string, params?: Params): T | undefined;
	all<T = Row>(sql: string, params?: Params): T[];
	/** Commit on return, roll back on throw. Nested calls use savepoints. */
	transaction<T>(work: Work<T>): T;
};

/** Only the code that opens a connection manages its lifetime. */
export type Connection = Sqlite & { close(): void };

export function filename(name: string) {
	if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(name))
		throw new Error('Invalid SQLite database name.');
	return name + '.sqlite';
}

/** Count real SQLite parameters, including repeated and numbered placeholders. */
export function checkBindings(expected: number, params: Params) {
	if (!Array.isArray(params) || params.length !== expected)
		throw new TypeError(`Expected ${expected} SQLite parameters.`);
	for (const value of params) {
		if (value === undefined)
			throw new TypeError('Bind null explicitly for a SQL NULL parameter.');
		// Bun binds unsafe numbers as REAL. WASM may coerce them to a rounded INTEGER.
		if (
			typeof value === 'number' &&
			Number.isInteger(value) &&
			!Number.isSafeInteger(value)
		)
			throw new RangeError(
				'Bind large SQLite integers as bigint, not an unsafe number.',
			);
		if (typeof value === 'bigint' && BigInt.asIntN(64, value) !== value)
			throw new RangeError(
				'SQLite integers must fit in a signed 64-bit value.',
			);
	}
}

export type Work<T> = () => T extends PromiseLike<unknown> ? never : T;

/** A driver would commit as soon as an async callback returned its promise. */
export function requireSync(work: unknown) {
	// Reject native async callbacks before they can schedule a write after await.
	if (Object.prototype.toString.call(work) === '[object AsyncFunction]')
		throw new TypeError('SQLite transactions must be synchronous');
}

export function synchronous<T>(work: Work<T>): T {
	requireSync(work);
	const value = work();
	if (
		value &&
		(typeof value === 'object' || typeof value === 'function') &&
		'then' in value &&
		typeof value.then === 'function'
	) {
		// The caller receives the synchronous error and never gets this promise.
		if (value instanceof Promise) void value.catch(() => {});
		throw new TypeError('SQLite transactions must be synchronous');
	}
	return value;
}
