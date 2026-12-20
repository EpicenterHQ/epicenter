/** Exact Markdown text. Only null means absent. An empty file exists. */
export type Source = string | null;

/** Keep the exact text originally opened, even through many local edits. */
export type Proposal = { base: Source; next: Source };

/**
 * A successful comparison or commit confirmed next. On a mismatch, keep
 * the proposal alongside current. A rejected request gives no such answer.
 */
export type ApplyResult =
	| { ok: true; current?: never }
	| { ok: false; current: Source };

/**
 * One authorized collection of Markdown sources. Implementations reject
 * failed requests. In particular, a lost reply is never evidence of a
 * mismatch or permission to replay a write.
 */
export type RecordCollection = {
	/** Read one key. A failed read must never look like absence. */
	get(key: string): Promise<Source>;

	/** A complete snapshot, including only existing records. */
	entries(): Promise<[key: string, source: string][]>;

	/**
	 * Under one writer reservation for this key, succeed if current equals
	 * next, otherwise replace only if current equals base. Compare exact text.
	 * The caller chooses how to handle a mismatch. Never merge implicitly.
	 *
	 * @example
	 * const { ok, current } = await records.apply(key, { base, next });
	 * if (!ok) review({ base, next, current });
	 */
	apply(key: string, proposal: Proposal): Promise<ApplyResult>;
};

export {
	type Collection,
	collection,
	type Entry,
	type InvalidRecord,
} from './collection.js';
export {
	type Conflict,
	type InvalidWrite,
	reconcile,
	type Write,
} from './reconcile.js';
