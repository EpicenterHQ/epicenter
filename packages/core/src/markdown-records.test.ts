import { expect, test } from 'bun:test';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expectOk } from 'wellcrafted/testing';

import { defineData } from './data.js';
import { field } from './field.js';
import { markdownRecords } from './markdown-records.js';

function fixture() {
	const home = mkdtempSync(join(tmpdir(), 'epicenter-markdown-'));
	const folder = join(home, 'data', 'recipes');
	const bind = () =>
		defineData(home, {
			recipes: { description: 'recipe', fields: { title: field.text() } },
			drafts: { description: 'draft', fields: {} },
		});
	const data = bind();
	expect(existsSync(join(home, 'data'))).toBe(false);
	mkdirSync(folder, { recursive: true });
	mkdirSync(join(home, 'data', 'drafts'));
	return {
		home,
		folder,
		data,
		bind,
		[Symbol.dispose]() {
			rmSync(home, { recursive: true, force: true });
		},
	};
}

test('registered records share the typed file and preserve the entire exact source', async () => {
	using f = fixture();
	const recipes = f.data.recipes;
	const source = markdownRecords(f.home, 'recipes');
	const key = 'soup';
	const text = '\uFEFF---\r\ntitle: "汤"\r\nextra:   [1, 2]\r\n---\r\n  café  ';
	expect(await source.get(key)).toBeNull();
	expect(await source.apply(key, { base: null, next: text })).toEqual({
		ok: true,
	});
	expect(readFileSync(join(f.folder, 'soup.md'), 'utf8')).toBe(text);
	const base = expectOk(await recipes.get(key));
	if (!base) throw Error('Missing record');
	expect(base.fields.title).toBe('汤');
	expect(await source.entries()).toEqual([[key, text]]);
	expectOk(
		await recipes.write(key, {
			base,
			next: { fields: { ...base.fields, title: 'Soup' }, body: base.body },
		}),
	);
	const changed = readFileSync(join(f.folder, 'soup.md'), 'utf8');
	expect(changed).toContain('extra: [1, 2]');
	expect(await source.apply(key, { base: text, next: null })).toEqual({
		ok: false,
		current: changed,
	});
	expect(await source.get(key)).toBe(changed);
});

test('stale writes, retries and deletion use the file visible at apply time', async () => {
	using f = fixture();
	const a = markdownRecords(f.home, 'drafts'),
		b = markdownRecords(f.home, 'drafts');
	const key = 'first';
	expect(await a.apply(key, { base: null, next: '' })).toEqual({ ok: true });
	expect(await b.get(key)).toBe('');
	expect(
		await Promise.all([
			a.apply(key, { base: '', next: 'one' }),
			b.apply(key, { base: '', next: 'two' }),
		]),
	).toEqual([{ ok: true }, { ok: false, current: 'one' }]);
	expect(await b.apply(key, { base: '', next: 'one' })).toEqual({ ok: true });
	writeFileSync(join(f.home, 'data/drafts/first.md'), 'manual');
	expect(await a.apply(key, { base: 'one', next: 'overwrite' })).toEqual({
		ok: false,
		current: 'manual',
	});
	for (let i = 0; i < 2; i++)
		expect(await a.apply(key, { base: 'manual', next: null })).toEqual({
			ok: true,
		});
	expect(await b.apply(key, { base: 'manual', next: 'offline' })).toEqual({
		ok: false,
		current: null,
	});
	expect(await a.entries()).toEqual([]);
});

test('malformed front matter and invalid declared fields are never silently overwritten', async () => {
	using f = fixture();
	const path = join(f.folder, 'tea.md');
	for (const original of [
		'missing title',
		'---\ntitle: 3\n---\n',
		'---\ntitle: "a"\ntitle: "b"\n---\n',
	]) {
		writeFileSync(path, original);
		const result = await f.data.recipes.write('tea', {
			base: null,
			next: { fields: { title: 'Tea' }, body: '' },
		});
		expect(result.error?.name).toBe('InvalidRecord');
		expect(readFileSync(path, 'utf8')).toBe(original);
	}
});

test('list only direct Markdown records in byte order and never return a partial listing', async () => {
	using f = fixture();
	const source = markdownRecords(f.home, 'recipes');
	for (const name of ['b.md', 'A.md', '茶.md', 'ignore.txt', 'a.md.bak'])
		writeFileSync(join(f.folder, name), name);
	mkdirSync(join(f.folder, 'nested'));
	writeFileSync(join(f.folder, 'nested', 'hidden.md'), 'hidden');
	expect(await source.entries()).toEqual([
		['A', 'A.md'],
		['b', 'b.md'],
		['茶', '茶.md'],
	]);
	writeFileSync(join(f.folder, 'bad.md'), Buffer.from([255]));
	await expect(source.get('bad')).rejects.toThrow();
	await expect(source.entries()).rejects.toThrow();
});

test('reject traversal, aliases, symlinks and missing directories without changing any files', async () => {
	using f = fixture();
	const source = markdownRecords(f.home, 'recipes');
	writeFileSync(join(f.folder, 'Café.md'), 'original');
	for (const id of [
		'',
		'.',
		'..',
		'a/b',
		'a\\b',
		'bad\0',
		'茶'.repeat(81),
		'café',
		'Cafe\u0301',
	]) {
		await expect(source.get(id)).rejects.toThrow();
		await expect(
			source.apply(id, { base: 'original', next: null }),
		).rejects.toThrow();
	}
	const outside = join(f.home, 'outside');
	writeFileSync(outside, 'secret');
	symlinkSync(outside, join(f.folder, 'link.md'));
	await expect(source.get('link')).rejects.toThrow();
	await expect(
		source.apply('link', { base: 'secret', next: null }),
	).rejects.toThrow();
	await expect(source.entries()).rejects.toThrow();
	expect(readFileSync(outside, 'utf8')).toBe('secret');
	expect(readdirSync(f.folder)).toHaveLength(2);
	renameSync(f.folder, f.folder + '-moved');
	await expect(source.get('absent')).rejects.toThrow();
	await expect(
		source.apply('absent', { base: 'old', next: null }),
	).rejects.toThrow();
	symlinkSync(f.folder + '-moved', f.folder);
	await expect(source.get('Café')).rejects.toThrow();
});

test('exact UTF-8 size boundary and invalid proposals preserve prior content', async () => {
	using f = fixture();
	const source = markdownRecords(f.home, 'drafts');
	const base = 'é'.repeat(131072);
	expect(await source.apply('a', { base: null, next: base })).toEqual({
		ok: true,
	});
	for (const next of [base + 'x', '\ud800', 'a\0'])
		await expect(source.apply('a', { base, next })).rejects.toThrow();
	await expect(source.apply('a', { base: null, next: null })).rejects.toThrow();
	expect(await source.get('a')).toBe(base);
});

test('an atomic replacement keeps a private file private and a retry leaves it untouched', async () => {
	using f = fixture();
	const path = join(f.home, 'data/drafts/private.md');
	writeFileSync(path, 'old', { mode: 0o600 });
	const source = markdownRecords(f.home, 'drafts');
	const update = { base: 'old', next: 'new' };
	expect(await source.apply('private', update)).toEqual({ ok: true });
	const saved = statSync(path);
	expect(saved.mode & 0o777).toBe(0o600);
	expect(await source.apply('private', update)).toEqual({ ok: true });
	expect(statSync(path).ino).toBe(saved.ino);
});

test('rebinding uses the new home and a typed create supplies the exact base', async () => {
	using a = fixture();
	using b = fixture();
	const rebound = defineData(b.home, a.data);
	const next = { fields: { title: 'Rice' }, body: '' };
	expectOk(await rebound.recipes.write('rice', { base: null, next }));
	const base = expectOk(await rebound.recipes.get('rice'));
	expect(base).toEqual(next);
	expect(expectOk(await a.data.recipes.get('rice'))).toBeNull();
	expectOk(await rebound.recipes.write('rice', { base, next: null }));
	expect(expectOk(await b.data.recipes.get('rice'))).toBeNull();
});
