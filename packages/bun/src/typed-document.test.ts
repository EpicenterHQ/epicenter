import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { partitionResults, unwrap } from 'wellcrafted/result';

import { document, field, sync } from './index.js';

const schema = {
	notes: { edited: field.datetime(), pinned: field.boolean() },
	folders: { name: field.text() },
};
const edited = '2026-12-31T20:00:00Z';

function home() {
	const root = mkdtempSync(join(tmpdir(), 'typed-document-'));
	return {
		directory: join(root, '.epicenter/documents'),
		[Symbol.dispose]() {
			rmSync(root, { recursive: true, force: true });
		},
	};
}

test('Notes: typed and untyped readers share storage, never their interpretation', async () => {
	using disk = home();
	const ref = document('notebook', schema, disk);
	{
		await using old = unwrap(
			await document('notebook', undefined, disk).open(),
		);
		const rows = old.collection('notes');
		unwrap(rows.set('old', { edited, pinned: false, rating: 5 }));
		unwrap(rows.text('old').insert(0, 'First line\nMarkdown'));
		unwrap(rows.set('bad', { edited, pinned: 'no' }));
		await using doc = unwrap(await ref.open());
		const notes = doc.collections.notes;
		const snapshot = unwrap(notes.get('old'))!;
		expect(snapshot.fields.pinned).toBe(false);
		expect(notes.create('old', { edited, pinned: false }).error).toBeTruthy();
		expect(notes.patch('missing', { pinned: true }).error).toBeTruthy();
		expect(unwrap(notes.get('missing'))).toBeNull();
		// @ts-expect-error The app can't write another lens's fields.
		expect(notes.patch('old', { rating: 1 }).error).toBeTruthy();
		// @ts-expect-error Validate JavaScript callers too, before any mutation.
		const bad = notes.patch('old', { pinned: true, edited: false });
		expect(bad.error).toBeTruthy();
		expect(rows.get('old')?.fields).toEqual({
			edited,
			pinned: false,
			rating: 5,
		});
		// @ts-expect-error Creation requires all declared nonoptional fields.
		expect(notes.create('new', {}).error).toBeTruthy();
		unwrap(notes.patch('old', { pinned: true }));
		expect(snapshot.fields.pinned).toBe(false);
		const { oks, errs } = partitionResults(notes.entries());
		expect(oks.map((note) => note.data.key)).toEqual(['old']);
		expect(errs.map((result) => result.error)).toMatchObject([
			{ name: 'InvalidRecord', key: 'bad' },
		]);
		expect(rows.get('bad')?.fields.pinned).toBe('no');
	}
	await using reopened = unwrap(await ref.open());
	expect(unwrap(reopened.collections.notes.get('old'))).toMatchObject({
		key: 'old',
		fields: { edited, rating: 5, pinned: true },
		body: 'First line\nMarkdown',
	});
});

test('subscriptions follow the key through creation, edits, deletion and reuse, only for their own lease', async () => {
	using disk = home();
	const ref = document('notebook', schema, disk);
	const first = unwrap(await ref.open());
	await using other = unwrap(await ref.open());
	const rows = other.collections.notes;
	let all = 0,
		selected = 0;
	const stop = first.collections.notes.subscribe(() => all++);
	first.collections.notes.subscribe('a', () => selected++);
	unwrap(other.collections.folders.create('a', { name: 'Folder' }));
	unwrap(rows.create('b', { edited, pinned: false }));
	expect([all, selected]).toEqual([1, 0]);
	unwrap(rows.create('a', { edited, pinned: false }));
	const stale = rows.text('a');
	unwrap(stale.insert(0, 'Title'));
	unwrap(rows.patch('a', { pinned: true, edited: '2027-01-01T00:00:00Z' }));
	expect([all, selected]).toEqual([4, 3]);
	stop();
	unwrap(rows.delete('a'));
	unwrap(rows.create('a', { edited, pinned: false }));
	expect(stale.insert(0, 'lost').error).toBeTruthy();
	unwrap(rows.text('a').insert(0, 'New'));
	expect([all, selected]).toEqual([4, 6]);
	unwrap(await first.close());
	unwrap(rows.patch('a', { pinned: true }));
	expect([all, selected]).toEqual([4, 6]);
});

test('offline replicas merge disjoint edits and sync incompatible rows without blocking valid notes', async () => {
	using a = home(),
		b = home();
	await using left = unwrap(await document('notebook', schema, a).open());
	await using right = unwrap(await document('notebook', schema, b).open());
	const notes = left.collections.notes;
	unwrap(notes.create('a', { edited, pinned: false }));
	unwrap(notes.text('a').insert(0, 'Title'));
	unwrap(await sync(left, right));
	let changes = 0;
	right.collections.notes.subscribe('a', () => changes++);
	unwrap(notes.patch('a', { pinned: true }));
	unwrap(left.collection('notes').set('bad', { edited: 1 }));
	unwrap(right.collections.notes.text('a').insert(5, '!'));
	unwrap(await sync(right, left));
	expect(changes).toBe(2);
	expect(right.collections.notes.get('bad').error?.name).toBe('InvalidRecord');
	expect(notes.text('a').read()).toBe('Title!');
	expect(unwrap(right.collections.notes.get('a'))?.fields.pinned).toBe(true);
});
