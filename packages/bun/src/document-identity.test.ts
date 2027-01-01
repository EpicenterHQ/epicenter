import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { handles } from '@epicenter/core/adapter';
import { field, sync } from '@epicenter/core/document';
import * as Y from '@y/y';
import { unwrap } from 'wellcrafted/result';

import { document, documents, localFor, markdown } from './local.js';

function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'document-identity-'));
	return {
		root,
		directory: join(root, '.epicenter', 'documents'),
		[Symbol.dispose]() {
			rmSync(root, { recursive: true, force: true });
		},
	};
}

function space(id: string, requests: string[]) {
	return handles(
		async (url) => {
			requests.push(url);
			return new Response(null, { status: 403 });
		},
		undefined,
		{ server: 'https://fixture.example', id },
	);
}

test('default and relative paths stay put after construction; aliases share a writer but not a schema', async () => {
	using home = fixture();
	const alias = join(home.root, 'alias');
	symlinkSync(home.root, alias, 'dir');
	const cwd = process.cwd();
	const refs = (() => {
		process.chdir(home.root);
		try {
			return [
				document('notes'),
				document(
					'notes',
					{ items: { title: field.text() } },
					{ directory: 'alias/.epicenter/documents' },
				),
			] as const;
		} finally {
			process.chdir(cwd);
		}
	})();
	const [first, second] = await Promise.all([refs[0].open(), refs[1].open()]);
	await using plain = unwrap(first);
	await using typed = unwrap(second);
	await using legacy = unwrap(
		await localFor(home.root).document('notes').open(),
	);
	unwrap(typed.collections.items.create('one', { title: 'Hello' }));
	expect(plain.collection('items').get('one')?.fields.title).toBe('Hello');
	unwrap(await plain.close());
	expect(legacy.collection('items').get('one')?.fields.title).toBe('Hello');
	expect(unwrap(await documents(home))).toEqual(['notes']);
});

test('discovery and open are scoped to the selected directory, not just the key', async () => {
	using home = fixture();
	const other = { directory: join(home.root, 'other') };
	expect(unwrap(await documents(other))).toEqual([]);
	expect(
		(await document('../escape', undefined, other).open()).error?.name,
	).toBe('InvalidDocumentName');
	await using first = unwrap(await document('notes', undefined, home).open());
	await using second = unwrap(await document('notes', undefined, other).open());
	await using extra = unwrap(await document('abc', undefined, other).open());
	expect(extra.name).toBe('abc');
	unwrap(first.map('entries').set('one', true));
	expect(second.map('entries').get('one')).toBeUndefined();
	expect(unwrap(await documents(other))).toEqual(['abc', 'notes']);
	expect(unwrap(await localFor(home.root).documents())).toEqual(['notes']);
});

test('the first snapshot pins a key even before any exchange', async () => {
	using home = fixture();
	{
		await using doc = unwrap(
			await localFor(home.root).document('draft').open(),
		);
		unwrap(doc.map('items').set('private', true));
	}
	const original = join(home.directory, 'draft.sqlite');
	const renamed = join(home.directory, 'public.sqlite');
	renameSync(original, renamed);
	expect((await document('public', undefined, home).open()).error?.name).toBe(
		'OpenFailed',
	);
	renameSync(renamed, original);
	await using restored = unwrap(
		await document('draft', undefined, home).open(),
	);
	expect(restored.map('items').get('private')).toBe(true);
});

test('a move retains the key and space; a rename cannot send history to another key', async () => {
	using home = fixture();
	const requests: string[] = [];
	const original = document('notes', undefined, home);
	{
		await using doc = unwrap(await original.open());
		unwrap(doc.map('items').set('private', true));
	}
	expect((await sync(original, space('one', requests))).error?.name).toBe(
		'AccessDenied',
	);
	const directory = join(home.root, 'replicas');
	renameSync(home.directory, directory);
	const moved = document('notes', undefined, { directory });
	expect((await sync(moved, space('two', requests))).error?.name).toBe(
		'DestinationMismatch',
	);
	expect((await sync(moved, space('one', requests))).error?.name).toBe(
		'AccessDenied',
	);
	renameSync(join(directory, 'notes.sqlite'), join(directory, 'other.sqlite'));
	const renamed = document('other', undefined, { directory });
	expect((await renamed.open()).error?.name).toBe('OpenFailed');
	expect((await sync(renamed, space('one', requests))).error).not.toBeNull();
	expect(requests).toHaveLength(2);
	expect(requests[0]).toContain('notes');
	expect(requests[0]).not.toContain(home.root);
});

test.each(['symlink', 'hardlink'])(
	'a file %s cannot create a second SQLite writer',
	async (kind) => {
		using home = fixture();
		await using doc = unwrap(await document('notes', undefined, home).open());
		const link = kind === 'symlink' ? symlinkSync : linkSync;
		link(
			join(home.directory, `${doc.name}.sqlite`),
			join(home.directory, 'other.sqlite'),
		);
		expect((await document('other', undefined, home).open()).error?.name).toBe(
			'OpenFailed',
		);
	},
);

test('destination-only metadata stays intact and cannot authenticate a legacy filename', async () => {
	using home = fixture();
	mkdirSync(home.directory, { recursive: true });
	const path = join(home.directory, 'unknown.sqlite');
	const binding = JSON.stringify({
		server: 'https://fixture.example',
		id: 'one',
	});
	{
		using db = new Database(path, { create: true });
		db.run(
			'CREATE TABLE metadata (id INTEGER PRIMARY KEY CHECK (id = 1), destination TEXT)',
		);
		db.run('INSERT INTO metadata VALUES (1, ?)', [binding]);
		db.run(
			'CREATE TABLE updates (id INTEGER PRIMARY KEY, bytes BLOB NOT NULL)',
		);
		const doc = new Y.Doc();
		doc.get('items', 'items').setAttr('original', 'kept');
		db.run('INSERT INTO updates (bytes) VALUES (?)', [
			Y.encodeStateAsUpdateV2(doc),
		]);
		doc.destroy();
	}
	const ref = localFor(home.root).document('unknown');
	{
		await using local = unwrap(await ref.open());
		expect(local.map('items').get('original')).toBe('kept');
	}
	const requests: string[] = [];
	for (const id of ['one', 'two'])
		expect((await sync(ref, space(id, requests))).error?.name).toBe(
			'DestinationMismatch',
		);
	expect(requests).toEqual([]);
	using db = new Database(path);
	expect(db.query('SELECT * FROM metadata').get()).toEqual({
		id: 1,
		destination: binding,
	});
});

test('standalone Markdown uses the directory itself and interoperates with legacy records', async () => {
	using home = fixture();
	const fields = { title: field.text() };
	const folder = join(home.root, '.epicenter/records/lessons');
	const lesson = { fields: { title: 'One' }, body: 'First lesson' };
	unwrap(
		await markdown(folder, fields).write('one', { base: null, next: lesson }),
	);
	expect(
		unwrap(await localFor(home.root).records('lessons').get('one')),
	).toEqual(lesson);
	expect(unwrap(await markdown(folder).get('one'))).toEqual(lesson);
});
