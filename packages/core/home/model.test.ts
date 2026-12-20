import { expect, test } from 'bun:test';
import { Type } from 'typebox';
import { field } from '../src/field.js';
import { control, readInputValue } from './model.js';

test('schema choices send their values, including false and empty text', () => {
	const input = { enabled: true, text: '1' };
	expect(readInputValue('done', field.boolean(), input)).toBe(false);
	expect(readInputValue('status', field.select(['new', '']), input)).toBe('');
	expect(
		readInputValue('status', Type.Union([Type.Literal(42), Type.Null()]), {
			...input,
			text: '0',
		}),
	).toBe(42);
	expect(
		readInputValue(
			'status',
			Type.Union([Type.Literal(42), Type.Null()]),
			input,
		),
	).toBeNull();
	expect(() =>
		readInputValue('amount', field.number(), { ...input, text: '' }),
	).toThrow('amount');
});

test('a list of choices preserves order and repetitions', () => {
	const schema = field.list(field.select(['x', 'y']));
	expect(control(schema)).toBe('json');
	expect(
		readInputValue('steps', schema, { enabled: true, text: '["y","x","y"]' }),
	).toEqual(['y', 'x', 'y']);
});

test('uploads use the declared file count and leave ordinary base64 alone', () => {
	const input = { enabled: true, text: '' };
	const files = field.files({ maxItems: 2, maxBytes: 4 });
	expect(control(files)).toBe('files');
	expect(readInputValue('parts', files, input)).toEqual([]);
	expect(() =>
		readInputValue(
			'parts',
			field.files({ min: 1, maxItems: 2, maxBytes: 4 }),
			input,
		),
	).toThrow('parts');
	expect(control(field.blob())).toBe('blob');
	expect(() => readInputValue('clip', field.blob(), input)).toThrow('clip');
	expect(control(Type.String({ contentEncoding: 'base64' }))).toBe('text');
	expect(control(Type.Object({ bytes: Type.String() }))).toBe('json');
	expect(control({ type: 'string', 'x-epicenter-blob': true })).toBe('blob');
});
