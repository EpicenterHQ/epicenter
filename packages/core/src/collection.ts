import { Err, Ok, type Result } from 'wellcrafted/result';
import {
	changeMarkdown,
	isMarkdown,
	type Markdown,
	readMarkdown,
	stringifyMarkdown,
} from './markdown.js';
import {
	type Conflict,
	changes,
	type InvalidWrite,
	same,
	valid,
	type Write,
} from './reconcile.js';
import type { RecordCollection, Source } from './record-api.js';

export type InvalidRecord = {
	name: 'InvalidRecord';
	key: string;
	reason: string;
};
export type Entry = Result<{ key: string; value: Markdown }, InvalidRecord>;
type ReadFailed = { name: 'ReadFailed' };
type Unconfirmed = { name: 'Unconfirmed' };

/** One authorized collection. Keys stay outside the editable value. */
export type Collection = {
	get(
		key: string,
	): Promise<Result<Markdown | null, ReadFailed | InvalidRecord>>;
	/** Complete snapshot. An unreadable file still occupies its key. */
	entries(): Promise<Result<Entry[], ReadFailed>>;
	/** Success confirms next. On Unconfirmed, keep the sent pair and reread. */
	write(
		key: string,
		write: Write,
	): Promise<
		Result<
			null,
			Conflict | InvalidWrite | InvalidRecord | ReadFailed | Unconfirmed
		>
	>;
};

function entry(key: string, source: string): Entry {
	const { fields, body, readable, notJson } = readMarkdown(source);
	const value = { fields, body };
	if (readable && !notJson.length && isMarkdown(value))
		return Ok({ key, value });
	return Err({
		name: 'InvalidRecord',
		key,
		reason: notJson.length
			? 'Invalid JSON on line ' +
				notJson.map((line) => line.lineNumber).join(', ')
			: 'Unreadable front matter',
	});
}

function decode(
	key: string,
	source: Source,
): Result<Markdown | null, InvalidRecord> {
	if (source === null) return Ok(null);
	const row = entry(key, source);
	return row.error ? row : Ok(row.data.value);
}

// Reactive editors can pass proxies that structuredClone cannot copy.
// Snapshot validated fields before awaiting I/O. Strings are immutable.
function snapshot(value: Markdown | null): Markdown | null {
	return value === null
		? null
		: {
				fields: JSON.parse(JSON.stringify(value.fields)),
				body: value.body,
			};
}

function isSource(value: unknown): value is Source {
	return value === null || typeof value === 'string';
}

/**
 * Adapt an exact-text store to structured records. Run beside the store
 * when possible. A write reads the current file and uses that exact text
 * as the condition on apply, so even an intervening format edit is safe.
 */
export function collection(store: RecordCollection): Collection {
	async function load(key: string): Promise<Result<Source, ReadFailed>> {
		try {
			const source = await store.get(key);
			return isSource(source) ? Ok(source) : Err({ name: 'ReadFailed' });
		} catch {
			return Err({ name: 'ReadFailed' });
		}
	}
	return {
		async get(key) {
			const source = await load(key);
			return source.error ? source : decode(key, source.data);
		},
		async entries() {
			try {
				const rows = await store.entries();
				const seen = new Set<string>();
				if (!Array.isArray(rows)) return Err({ name: 'ReadFailed' });
				const entries: Entry[] = [];
				for (const row of rows) {
					if (!Array.isArray(row) || row.length !== 2)
						return Err({ name: 'ReadFailed' });
					const [key, source] = row;
					if (
						typeof key !== 'string' ||
						seen.has(key) ||
						typeof source !== 'string'
					)
						return Err({ name: 'ReadFailed' });
					seen.add(key);
					entries.push(entry(key, source));
				}
				return Ok(entries);
			} catch {
				return Err({ name: 'ReadFailed' });
			}
		},
		async write(key, write) {
			if (!valid(write.base) || !valid(write.next))
				return Err({ name: 'InvalidWrite' });
			const base = snapshot(write.base);
			const next = snapshot(write.next);
			const loaded = await load(key);
			if (loaded.error) return loaded;
			const source = loaded.data;
			const current = decode(key, source);
			if (current.error) return current;
			if (same(current.data, next)) return Ok(null);
			if (!same(current.data, base))
				return Err({ name: 'Conflict', current: current.data });
			const text =
				next === null
					? null
					: source === null || base === null
						? stringifyMarkdown(next)
						: changeMarkdown(source, changes(base, next));
			try {
				const result = await store.apply(key, { base: source, next: text });
				if (result.ok === true) return Ok(null);
				if (result.ok !== false || !isSource(result.current))
					return Err({ name: 'Unconfirmed' });
				const latest = decode(key, result.current);
				if (latest.error) return latest;
				return same(latest.data, next)
					? Ok(null)
					: Err({ name: 'Conflict', current: latest.data });
			} catch {
				return Err({ name: 'Unconfirmed' });
			}
		},
	};
}
