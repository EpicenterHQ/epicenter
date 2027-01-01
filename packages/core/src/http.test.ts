import { expect, test } from 'bun:test';

import { unwrap } from 'wellcrafted/result';

import { httpRecords } from './http.js';

test('bind exactly one collection without discovery, preserve nested paths and stop on disconnect', async () => {
	const root = new URL('https://example.org/books/notes/');
	const owner = new AbortController();
	const urls: string[] = [];
	const notes = httpRecords(root, {
		signal: owner.signal,
		async send(url, init) {
			urls.push(url);
			expect(init.redirect).toBe('error');
			return Response.json({
				records: [],
				nextCursor: urls.length === 1 ? 'part 2&more' : null,
			});
		},
	});
	root.pathname = '/other';
	expect(urls).toEqual([]);
	expect(unwrap(await notes.entries())).toEqual([]);
	expect(urls).toEqual([
		'https://example.org/books/notes',
		'https://example.org/books/notes?cursor=part%202%26more',
	]);
	owner.abort();
	expect((await notes.entries()).error).not.toBeNull();
	expect(urls.length).toBe(2);
});

test('an item stays a single URL segment, and invalid paths never dispatch', async () => {
	const urls: string[] = [];
	const notes = httpRecords('https://example.org/notes', {
		async send(url) {
			urls.push(url);
			return Response.json({ key: 'a?#', source: 'Tea' });
		},
	});
	expect(unwrap(await notes.get('a?#'))?.body).toBe('Tea');
	for (const key of ['..', '../other', 'a/b'])
		expect((await notes.get(key)).error).not.toBeNull();
	expect(urls).toEqual(['https://example.org/notes/a%3F%23']);
});
