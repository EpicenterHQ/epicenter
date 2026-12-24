import { expect, test } from 'bun:test';

import * as markdown from './markdown-api.js';

test('a new file has one JSON value per field and a verbatim body', () => {
	const value = {
		fields: {
			title: '001',
			pinned: false,
			labels: ['雨', 'two\nlines'],
			garden: { color: 'sage', order: 3, due: null },
		},
		body: '---\n# A heading\r\n',
	};
	const text = markdown.stringify(value);
	expect(text).toBe(
		'---\ntitle: "001"\npinned: false\nlabels: ["雨", "two\\nlines"]\ngarden: {"color": "sage", "order": 3, "due": null}\n---\n' +
			value.body,
	);
	expect(markdown.read(text)).toEqual({
		...value,
		readable: true,
		notJson: [],
	});
});

test('empty fields keep a body that starts with front matter unambiguous', () => {
	for (const body of ['', '---\nx: true\n---\nHello']) {
		const source = markdown.stringify({ fields: {}, body });
		expect(source).toBe(body ? `---\n---\n${body}` : '');
		expect(markdown.read(source).body).toBe(body);
	}
});

test('edits preserve unrelated lines including unreadable values and their endings', () => {
	const base =
		'---\r\ngarden: {"x":1}\r\nstatus: old\npinned: false\r\n---\r\nTea';
	const next = markdown.change(base, { set: { pinned: true } });
	expect(next).toBe(base.replace('false', 'true'));
	expect(markdown.read(next).notJson).toEqual([
		{ key: 'status', text: 'old', lineNumber: 3 },
	]);
	expect(markdown.change(next, { body: '' })).toBe(next.slice(0, -3));
	expect(markdown.change('Tea', {})).toBe('Tea');
});

test('storing null and removing a field are different edits', () => {
	const base = markdown.change('Tea', { set: { due: null } });
	expect(markdown.read(base).fields).toEqual({ due: null });
	expect(
		markdown.read(markdown.change(base, { removed: ['due'] })).fields,
	).toEqual({});
});

test('refuse broken front matter and edits that cannot produce valid field lines', () => {
	const broken = '---\nx: 1\nx: 2\n---\nTea';
	expect(markdown.read(broken).readable).toBe(false);
	expect(() => markdown.change(broken, { body: 'Coffee' })).toThrow();
	expect(() => markdown.change('Tea', { set: { 'a: 1\nb': 2 } })).toThrow();
	expect(() =>
		markdown.stringify({ fields: { score: [NaN] }, body: '' }),
	).toThrow();
});
