import { Err, Ok, type Result } from 'wellcrafted/result';

import {
	type FieldValues,
	isMarkdown,
	type Markdown,
	readMarkdown,
	stringifyMarkdown,
} from './markdown.js';
import {
	type Conflict,
	type InvalidWrite,
	same,
	valid,
	type Write,
} from './reconcile.js';
import type { Source, SourceStore } from './record-store.js';
import { validText } from './record-text.js';

export type InvalidRecord = {
	name: 'InvalidRecord';
	key: string;
	message: string;
};
export type Entry<F extends FieldValues = FieldValues> = [
	key: string,
	value: Markdown<F>,
];
type Failure = {
	name:
		| 'ReadFailed'
		| 'NeedsConnection'
		| 'AccessDenied'
		| 'Refused'
		| 'Aborted'
		| 'InvalidDocumentName';
	message: string;
	status?: number;
};
type Unconfirmed = { name: 'Unconfirmed'; message: string };

/** The key stays outside the value. Always keep the original value as base. */
export type Collection<F extends FieldValues = FieldValues> = {
	get(
		key: string,
	): Promise<Result<Markdown<F> | null, Failure | InvalidRecord>>;
	entries(): Promise<Result<Entry<F>[], Failure | InvalidRecord>>;
	write(
		key: string,
		edit: Write<F>,
	): Promise<
		Result<
			null,
			Failure | InvalidRecord | InvalidWrite | Conflict<F> | Unconfirmed
		>
	>;
};

const readFailed = {
	name: 'ReadFailed',
	message: 'Could not read the records.',
} as const;
const unconfirmed = {
	name: 'Unconfirmed',
	message: 'Read the record again before retrying.',
} as const;
const invalid = {
	name: 'InvalidWrite',
	message: 'Supply the original Markdown and its replacement.',
} as const;

// Only forward known transport failures. A lost reply never implies a conflict.
function failure<E extends Failure | Unconfirmed>(
	error: unknown,
	fallback: E,
): Failure | E {
	if (
		error &&
		typeof error === 'object' &&
		'message' in error &&
		typeof error.message === 'string' &&
		'name' in error
	) {
		switch (error.name) {
			case 'NeedsConnection':
			case 'AccessDenied':
			case 'Refused':
			case 'Aborted':
			case 'InvalidDocumentName':
				return { ...error, name: error.name, message: error.message };
		}
	}
	return fallback;
}

function decode<F extends FieldValues>(
	key: string,
	source: string,
	validate?: (fields: FieldValues) => boolean,
): Result<Markdown<F>, InvalidRecord> {
	const { fields, body, readable, notJson } = readMarkdown(
		source.replace(/^\uFEFF/, ''),
	);
	if (
		!readable ||
		notJson.length ||
		!isMarkdown({ fields, body }) ||
		(validate && !validate(fields))
	)
		return Err({
			name: 'InvalidRecord',
			key,
			message: 'Invalid Markdown or fields in ' + key + '.',
		});
	return Ok({ fields: fields as F, body });
}

function snapshot<F extends FieldValues>(
	value: Markdown<F> | null,
): Markdown<F> | null {
	return value === null
		? null
		: { fields: JSON.parse(JSON.stringify(value.fields)), body: value.body };
}

/** Adapt exact storage to one structured API. No source or revision travels with a value. */
export function collection<F extends FieldValues = FieldValues>(
	store: SourceStore,
	validate?: (fields: FieldValues) => boolean,
): Collection<F> {
	async function load(key: string): Promise<Result<Source, Failure>> {
		try {
			const source = await store.get(key);
			return source === null || typeof source === 'string'
				? Ok(source)
				: Err(readFailed);
		} catch (error) {
			return Err(failure(error, readFailed));
		}
	}
	function conflict(current: Markdown<F> | null, next: Markdown<F> | null) {
		return same(current, next)
			? Ok(null)
			: Err({
					name: 'Conflict' as const,
					current,
					message: 'The record changed. Review the current value.',
				});
	}
	return {
		async get(key) {
			const { data, error } = await load(key);
			if (error) return Err(error);
			return data === null ? Ok(null) : decode<F>(key, data, validate);
		},
		async entries() {
			try {
				const rows = await store.entries();
				if (!Array.isArray(rows)) return Err(readFailed);
				const seen = new Set<string>();
				const entries: Entry<F>[] = [];
				for (const row of rows) {
					if (!Array.isArray(row) || row.length !== 2) return Err(readFailed);
					const [key, source] = row;
					if (
						typeof key !== 'string' ||
						seen.has(key) ||
						typeof source !== 'string'
					)
						return Err(readFailed);
					seen.add(key);
					const { data, error } = decode<F>(key, source, validate);
					if (error) return Err(error);
					entries.push([key, data]);
				}
				return Ok(entries);
			} catch (error) {
				return Err(failure(error, readFailed));
			}
		},
		async write(key, edit) {
			if (
				!edit ||
				!valid(edit.base) ||
				!valid(edit.next) ||
				(edit.base === null && edit.next === null)
			)
				return Err(invalid);
			const base = snapshot(edit.base);
			const next = snapshot(edit.next);
			const text = next === null ? null : stringifyMarkdown(next);
			if (text !== null && !validText(text)) return Err(invalid);
			if (
				validate &&
				((base && !validate(base.fields)) || (next && !validate(next.fields)))
			)
				return Err(invalid);
			// Re-read for the exact condition even when an older file uses different
			// spacing or key order. Never substitute a newer value for the caller's base.
			const { data: source, error } = await load(key);
			if (error) return Err(error);
			const current =
				source === null ? Ok(null) : decode<F>(key, source, validate);
			if (current.error) return Err(current.error);
			if (!same(current.data, base) || same(current.data, next))
				return conflict(current.data, next);
			try {
				const result = await store.apply(key, { base: source, next: text });
				if (result.ok === true) return Ok(null);
				if (
					result.ok !== false ||
					(result.current !== null && typeof result.current !== 'string')
				)
					return Err(unconfirmed);
				const latest =
					result.current === null
						? Ok(null)
						: decode<F>(key, result.current, validate);
				return latest.error ? Err(latest.error) : conflict(latest.data, next);
			} catch (error) {
				return Err(failure(error, unconfirmed));
			}
		},
	};
}
