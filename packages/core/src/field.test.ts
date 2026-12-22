import { expect, expectTypeOf, test } from 'bun:test';

import { type Static, Type } from 'typebox';
import { Value } from 'typebox/value';

import { field } from './field.js';

test('field helpers compose with TypeBox and keep optional literal choices', () => {
	const levels = ['low', 'high'] as const;
	const limit = field.integer({ minimum: 0, maximum: 2 });
	const schema = Type.Object({
		priority: Type.Optional(field.select(levels)),
		items: field.list(
			Type.Object({ label: field.text({ minLength: 1, maxLength: 3 }), limit }),
			{ minItems: 1, maxItems: 2 },
		),
	});
	expectTypeOf<Static<typeof schema>['priority']>().toEqualTypeOf<
		'low' | 'high' | undefined
	>();
	expect(schema.properties.priority).toEqual(
		Type.Optional(field.select(levels)),
	);
	const row = { label: 'abc', limit: 2 };
	expect(Value.Check(schema, { items: [row] })).toBe(true);
	expect(Value.Check(schema, { items: [row, row], priority: 'low' })).toBe(
		true,
	);
	for (const items of [
		[],
		[row, row, row],
		[{ ...row, label: '' }],
		[{ ...row, label: 'abcd' }],
		[{ ...row, limit: -1 }],
		[{ ...row, limit: 3 }],
	])
		expect(Value.Check(schema, { items })).toBe(false);
});

test('unsupported constraints fail even alongside valid options', () => {
	expect(() => {
		// @ts-expect-error Unknown option alongside a valid pattern
		field.text({ pattern: 'x', max: 2 });
	}).toThrow(/"max"/);
	expect(() => {
		// @ts-expect-error Unsupported list constraint
		Type.Optional(field.list(field.text(), { max: 3 }));
	}).toThrow(/"max"/);
	const stale = { description: 'Day', optional: true };
	expect(() => field.date(stale)).toThrow(/"optional"/);
	const typo = { description: 'Days', minimun: 1 };
	expect(() => field.number(typo)).toThrow(/"minimun"/);
	expect(() => field.files({ maxBytes: 2, maxItems: 1, minItems: 2 })).toThrow(
		/minItems/,
	);
});
