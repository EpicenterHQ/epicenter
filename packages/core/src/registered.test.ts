import { expect, test } from 'bun:test';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Type } from 'typebox';
import { expectOk } from 'wellcrafted/testing';

import { defineData, field, type Markdown, type Records } from './index.js';

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), 'typed-records-'));
	mkdirSync(join(dir, 'data', 'recipes'), { recursive: true });
	const { recipes } = defineData(dir, {
		recipes: {
			description: 'recipe',
			fields: { title: field.text(), favorite: Type.Optional(field.boolean()) },
		},
	});
	return {
		dir,
		recipes,
		file: join(dir, 'data', 'recipes', 'tea.md'),
		[Symbol.dispose]() {
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

test('a registered collection reads detached Markdown and requires a complete base', async () => {
	using f = fixture();
	const { recipes } = f;
	const original =
		'\uFEFF---\r\ntitle:    "Tea"\r\nextra: [1,2]\r\n---\r\nBody\r\n';
	writeFileSync(f.file, original);
	const base = expectOk(await recipes.get('tea'));
	if (!base) throw Error('Expected tea');
	expect(base).toMatchObject({
		fields: { title: 'Tea', extra: [1, 2] },
		body: 'Body\r\n',
	});
	expect(recipes).not.toHaveProperty('source');
	for (const method of ['create', 'edit', 'patch', 'delete', 'list', 'apply'])
		expect(recipes).not.toHaveProperty(method);
	const next = { fields: { ...base.fields, favorite: true }, body: base.body };
	expectOk(
		await recipes.write('tea', {
			base: JSON.parse(JSON.stringify(base)),
			next,
		}),
	);
	expect(readFileSync(f.file, 'utf8')).toBe(
		'---\ntitle: "Tea"\nextra: [1, 2]\nfavorite: true\n---\nBody\r\n',
	);
	expect(expectOk(await recipes.entries())).toEqual([['tea', next]]);
	expect(
		(await recipes.write('tea', { base, next: null })).error,
	).toMatchObject({ name: 'Conflict', current: next });
	expectOk(await recipes.write('tea', { base: next, next: null }));
	expect(
		(await recipes.write('tea', { base: next, next: base })).error,
	).toMatchObject({ name: 'Conflict', current: null });
});

test('invalid field types and missing bases are rejected before changing the file', async () => {
	using f = fixture();
	const { recipes } = f;
	const next = { fields: { title: 'Tea' }, body: '' };
	const records: Records<{ title: string; favorite?: boolean }> = recipes;
	expectOk(await records.write('tea', { base: null, next }));
	// @ts-expect-error The original value is required even in an untyped caller.
	expect((await recipes.write('tea', { next })).error?.name).toBe(
		'InvalidWrite',
	);
	expect(
		(
			await recipes.write('tea', {
				base: next,
				// @ts-expect-error A declared title must be text.
				next: { fields: { title: false }, body: '' },
			})
		).error?.name,
	).toBe('InvalidWrite');
	const saved: Markdown<{ title: string }> | null = expectOk(
		await recipes.get('tea'),
	);
	expect(saved).toEqual(next);
	writeFileSync(f.file, '---\ntitle: false\n---\n');
	expect((await recipes.get('tea')).error?.name).toBe('InvalidRecord');
	expect((await recipes.entries()).error?.name).toBe('InvalidRecord');
	expect(
		(await recipes.write('tea', { base: next, next: null })).error?.name,
	).toBe('InvalidRecord');
	expect(readFileSync(f.file, 'utf8')).toBe('---\ntitle: false\n---\n');
});
