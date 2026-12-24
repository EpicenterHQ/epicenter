import { Err, Ok, type Result } from 'wellcrafted/result';

import {
	type FieldValues,
	isMarkdown,
	type JsonValue,
	type Markdown,
} from './markdown.js';

/** The full value the editor started from and its latest replacement. */
export type Write<F extends FieldValues = FieldValues> = {
	base: Markdown<F> | null;
	next: Markdown<F> | null;
};
export type Conflict<F extends FieldValues = FieldValues> = {
	name: 'Conflict';
	current: Markdown<F> | null;
	message: string;
};
export type InvalidWrite = { name: 'InvalidWrite'; message: string };

export function valid(value: unknown): value is Markdown | null {
	return value === null || isMarkdown(value);
}

// Only a missing field is undefined. JSON null is a present value.
function equal(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
	if (a === b) return true;
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
	if (Array.isArray(a))
		return (
			Array.isArray(b) &&
			a.length === b.length &&
			a.every((item, i) => equal(item, b[i]))
		);
	if (Array.isArray(b)) return false;
	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length &&
		keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]))
	);
}

export function same(a: Markdown | null, b: Markdown | null) {
	return (
		a === b ||
		(a !== null && b !== null && a.body === b.body && equal(a.fields, b.fields))
	);
}

const field = (fields: FieldValues, key: string) =>
	Object.hasOwn(fields, key) ? fields[key] : undefined;

/** Keep formatting on every line the edit leaves alone. */
export function changes(base: Markdown, next: Markdown) {
	return {
		set: Object.fromEntries(
			Object.entries(next.fields).filter(
				([key, value]) => !equal(value, field(base.fields, key)),
			),
		),
		removed: Object.keys(base.fields).filter(
			(key) => !Object.hasOwn(next.fields, key),
		),
		...(base.body === next.body ? {} : { body: next.body }),
	};
}

/**
 * Propose a new conditional write when the app allows independent changes
 * to top-level fields and the body. Validate app-specific rules before saving.
 * A conflict has no side effects. Keep the original draft for review.
 */
export function reconcile(
	{ base, next }: Write,
	current: Markdown | null,
): Result<Write, Conflict | InvalidWrite> {
	if (!valid(base) || !valid(next) || !valid(current))
		return Err({ name: 'InvalidWrite', message: 'Invalid Markdown edit.' });
	if (same(current, next) || same(base, next))
		return Ok({ base: current, next: current });
	if (same(current, base)) return Ok({ base: current, next });
	const conflict = Err({
		name: 'Conflict' as const,
		current,
		message: 'The record changed. Review the current value.',
	});
	if (!base || !next || !current) return conflict;
	const { set, removed, body } = changes(base, next);
	if (body !== undefined && current.body !== base.body && current.body !== body)
		return conflict;
	for (const key of [...Object.keys(set), ...removed]) {
		const saved = field(current.fields, key);
		if (
			!equal(saved, field(base.fields, key)) &&
			!equal(saved, field(next.fields, key))
		)
			return conflict;
	}
	const fields = { ...current.fields, ...set };
	for (const key of removed) delete fields[key];
	return Ok({ base: current, next: { fields, body: body ?? current.body } });
}
