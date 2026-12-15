import { expect, test } from 'bun:test';
import { type TSchema, Type } from 'typebox';
import { field, objectSchema } from '../src/field.js';
import { createFields, readFields, recordBody, resultText } from './model.js';

function draft(schema: TSchema) {
	const [item] = createFields(objectSchema({ value: schema }));
	if (!item || !('text' in item))
		throw new Error('Expected a text or choice field');
	return item;
}

function choice(schema: TSchema) {
	const item = draft(schema);
	if (item.kind !== 'choice') throw new Error('Expected a choice');
	expect(item.include).toBeUndefined();
	return item;
}

function select(item: ReturnType<typeof choice>, label: string) {
	const option = item.options.find((option) => option.label === label);
	if (!option) throw new Error(`Missing option ${label}`);
	item.text = option.value;
	return readFields([item]);
}

test('optional booleans start omitted and can return to omitted after either answer', () => {
	const item = choice(field.boolean({ optional: true }));
	expect(item.options.map((option) => option.label)).toEqual([
		'Omit',
		'Yes',
		'No',
	]);
	expect(readFields([item])).toStrictEqual({});
	expect(select(item, 'No')).toStrictEqual({ value: false });
	expect(select(item, 'Yes')).toStrictEqual({ value: true });
	expect(select(item, 'Omit')).toStrictEqual({});
});

test('required choices start unanswered and never offer omission', () => {
	for (const schema of [field.boolean(), field.select(['left', 'right'])]) {
		const item = choice(schema);
		expect(() => readFields([item])).toThrow('Choose');
		expect(item.options.some((option) => option.raw === undefined)).toBe(false);
		item.text = 'invalid';
		expect(() => readFields([item])).toThrow('Choose');
	}
	expect(select(choice(field.boolean()), 'No')).toStrictEqual({ value: false });
});

test('Omit leaves out the key even when a choice matches the app default', () => {
	const item = choice(
		field.select(['all', 'outflow', 'inflow'], { optional: true }),
	);
	expect(readFields([item])).toStrictEqual({});
	expect(select(item, 'All')).toStrictEqual({ value: 'all' });
	expect(select(item, 'Omit')).toStrictEqual({});
	const single = choice(Type.Optional(Type.Literal('nothing-to-answer')));
	expect(select(single, 'Nothing-to-answer')).toStrictEqual({
		value: 'nothing-to-answer',
	});
});

test('a nullable select offers Clear separately from Omit and preserves declared order', () => {
	const item = choice(
		Type.Optional(
			Type.Union([field.select(['hear', 'say', 'done']), Type.Null()]),
		),
	);
	expect(item.options.map((option) => option.label)).toEqual([
		'Omit',
		'Hear',
		'Say',
		'Done',
		'Clear',
	]);
	expect(select(item, 'Say')).toStrictEqual({ value: 'say' });
	expect(select(item, 'Clear')).toStrictEqual({ value: null });
	expect(select(item, 'Omit')).toStrictEqual({});
});

test('literal text cannot impersonate Omit, Clear or the empty string', () => {
	const item = choice(
		Type.Optional(
			Type.Union([field.select(['omit', 'Clear', '']), Type.Null()]),
		),
	);
	expect(select(item, '"omit"')).toStrictEqual({ value: 'omit' });
	expect(select(item, '"Clear"')).toStrictEqual({ value: 'Clear' });
	expect(select(item, '""')).toStrictEqual({ value: '' });
	expect(select(item, 'Clear')).toStrictEqual({ value: null });
	expect(select(item, 'Omit')).toStrictEqual({});
});

test('one open branch keeps the full editor even alongside literal choices', () => {
	const item = draft(
		Type.Optional(Type.Union([field.date(), Type.Literal('')])),
	);
	expect(item.kind).toBe('json');
	expect(item.include).toBe(false);
	item.include = true;
	item.text = '"2026-12-13"';
	expect(readFields([item])).toStrictEqual({ value: '2026-12-13' });
});

test('literal choices send their original values, including empty text and null', () => {
	const item = choice(field.select(['new', '']));
	expect(select(item, '""')).toStrictEqual({ value: '' });
	const status = choice(Type.Union([Type.Literal(42), Type.Null()]));
	expect(select(status, '42')).toStrictEqual({ value: 42 });
	expect(select(status, 'null')).toStrictEqual({ value: null });
});

test('only included inputs are parsed, and zero is a value', () => {
	const item = draft(field.number({ optional: true }));
	expect(readFields([item])).toStrictEqual({});
	item.include = true;
	expect(() => readFields([item])).toThrow('number');
	item.text = '0';
	expect(readFields([item])).toStrictEqual({ value: 0 });
	item.include = false;
	expect(readFields([item])).toStrictEqual({});
});

test('date and date-time fields keep their original string, including the offset', () => {
	const day = draft(field.date());
	expect(day.kind).toBe('date');
	const instant = draft(field.datetime());
	expect(instant.kind).toBe('date-time');
	for (const [item, text] of [
		[day, '2026-12-13'],
		[instant, '2026-12-13T22:00:00-08:00'],
	] as const) {
		item.text = text;
		expect(readFields([item])).toEqual({ value: text });
	}
});

test('a list of choices preserves order and repetitions', () => {
	const item = draft(field.list(field.select(['x', 'y'])));
	expect(item.kind).toBe('json');
	expect(() => readFields([item])).toThrow('JSON');
	item.text = '["y","x","y"]';
	expect(readFields([item])).toEqual({ value: ['y', 'x', 'y'] });
});

test('uploads keep declared limits and leave ordinary base64 alone', () => {
	const fields = createFields(
		objectSchema({
			parts: field.files({ maxItems: 2, maxBytes: 4 }),
			clip: field.blob({ optional: true }),
		}),
	);
	expect(fields.map((item) => item.kind)).toEqual(['files', 'blob']);
	const [parts, clip] = fields;
	if (parts?.kind !== 'files' || clip?.kind !== 'blob')
		throw new Error('Expected uploads');
	expect(readFields([parts, clip])).toEqual({ parts: [] });
	clip.include = true;
	expect(() => readFields([clip])).toThrow('clip');
	const required = createFields(
		objectSchema({ parts: field.files({ minItems: 1, maxItems: 2, maxBytes: 4 }) }),
	);
	expect(() => readFields(required)).toThrow('parts');
	expect(draft(Type.String({ contentEncoding: 'base64' })).kind).toBe('text');
	expect(draft(Type.Object({ bytes: Type.String() })).kind).toBe('json');
});

test('record links resolve from the record file and preserve surrounding text', () => {
	expect(
		recordBody(
			'A [listen](clip/audio.m4a) · [read](../notes/a%20b%23c.md)\n',
			'data/audio/1.md',
		),
	).toEqual([
		{ text: 'A ' },
		{ text: 'listen', href: '/files/data/audio/clip/audio.m4a' },
		{ text: ' · ' },
		{ text: 'read', href: '/files/data/notes/a%20b%23c.md' },
		{ text: '\n' },
	]);
});

test('unsupported links and records with no file stay plain text', () => {
	for (const target of [
		'https://example.org',
		'//host',
		'/apps/',
		'../../actions/',
		'%2e%2e/foo',
		'%2f',
		'.env',
		'a%zz',
		'javascript:alert',
	]) {
		const body = `[link](${target})`;
		expect(recordBody(body, 'data/n.md')).toEqual([{ text: body }]);
	}
	const body = '[file](clip.md)';
	expect(recordBody(body)).toEqual([{ text: body }]);
});

test('only strings and text responses have a reading view, including partial transcripts', () => {
	expect(resultText('one\ntwo')).toEqual({ text: 'one\ntwo' });
	expect(resultText({ text: 'some', truncated: true, nextOffset: 4 })).toEqual({
		text: 'some',
		truncated: true,
	});
	expect(resultText({ text: '' })?.text).toBe('');
	for (const value of [null, 0, false, { text: 1 }, ['a'], { id: 'a' }])
		expect(resultText(value)).toBeUndefined();
});
