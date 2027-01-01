import { expect, test } from 'bun:test';

import { Type } from 'typebox';
import { expectOk } from 'wellcrafted/testing';

import { field, local, materialize } from './index';

test('each editor interprets the same local rows through its own lens', async () => {
	const fields = {
		edited: field.datetime(),
		pinned: Type.Optional(field.boolean()),
	};
	const ref = local.document('notebook-lenses', { notes: fields });
	await using doc = expectOk(await ref.open());
	await using second = expectOk(
		await local
			.document(ref.name, {
				notes: { status: field.select(['draft', 'done']) },
			})
			.open(),
	);
	const notes = doc.collections.notes;
	const edited = '2026-12-31T21:00:00Z';
	expectOk(notes.create('a', { edited }));
	expect(expectOk(notes.get('a'))?.fields.pinned).toBeUndefined();
	expect(second.collections.notes.get('a').error?.name).toBe('InvalidRecord');
	expectOk(second.collections.notes.patch('a', { status: 'done' }));
	const status: 'draft' | 'done' | undefined = expectOk(
		second.collections.notes.get('a'),
	)?.fields.status;
	expect(status).toBe('done');
	expectOk(notes.patch('a', { pinned: true }));
	expect(expectOk(second.collections.notes.get('a'))?.fields.status).toBe(
		'done',
	);
	// @ts-expect-error Invalid select values must fail at compile time and at runtime.
	const bad = second.collections.notes.patch('a', { status: 'other' });
	expect(bad.error).toBeTruthy();
});

test('a declaration alone creates no export and a non-row does not hide later notes', async () => {
	const ref = local.document('mixed-roots', { notes: { title: field.text() } });
	await using doc = expectOk(await ref.open());
	expect(expectOk(materialize(doc)).size).toBe(0);
	expectOk(doc.map('notes').set('foreign', 'plain attribute'));
	const notes = doc.collections.notes;
	expectOk(notes.create('valid', { title: 'A note' }));
	expect(notes.get('foreign').error?.name).toBe('InvalidRecord');
	expect(
		notes
			.entries()
			.map((result) => result.error?.key ?? result.data?.key)
			.sort(),
	).toEqual(['foreign', 'valid']);
	expect(doc.map('notes').get('foreign')).toBe('plain attribute');
});
