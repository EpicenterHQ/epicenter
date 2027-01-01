import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { handles, keepSynced, yjsPool } from '@epicenter/core/adapter';
import {
	type DocumentReference,
	sync as engineSync,
} from '@epicenter/core/document';
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import {
	document,
	documents,
	field,
	markdown,
	pull,
	read,
	sqlite,
	stringify,
	sync,
} from './index.js';
import { openStored } from './storage.js';

function opened(result: Awaited<ReturnType<DocumentReference['open']>>) {
	if (result.error) throw Error(result.error.message);
	return result.data;
}

function temporary() {
	const dir = mkdtempSync(join(tmpdir(), 'bun-library-'));
	return {
		dir,
		directory: join(dir, '.epicenter/documents'),
		[Symbol.dispose]() {
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
test('one editor per file, exchange both ways, pull without sending and reopen after disposal', async () => {
	using home = temporary();
	for (const name of ['', 'A', './tasks', '../tasks', 'a/b', 'a'.repeat(64)])
		expect((await document(name, undefined, home).open()).error).not.toBeNull();
	expect(expectOk(await documents(home))).toEqual([]);
	const [first, second] = await Promise.all([
		document('a', undefined, home).open(),
		document('a', undefined, home).open(),
	]);
	const a = opened(first),
		again = opened(second);
	expect(a).not.toBe(again);
	expectOk(await again.close());
	expect(a.name).toBe('a');
	await using b = opened(await document('b', undefined, home).open());
	expect(expectOk(await documents(home))).toEqual(['a', 'b']);
	const tasks = a.collection('tasks');
	const other = b.collection('tasks');
	expectOk(tasks.set('one', { done: false }));
	expectOk(tasks.text('one').insert(0, 'Local'));
	expectOk(await engineSync(a, b));
	expectOk(tasks.patch('one', { done: true }));
	expectOk(other.text('one').replace('Local', 'Remote'));
	expectOk(await pull(b, a));
	expect(tasks.get('one')?.body).toBe('Local');
	expect(other.get('one')?.fields.done).toBe(true);
	expect((await sync(a, b)).error).toBeNull();
	expectOk(await a.close());
	expect((await tasks.delete('one')).error).not.toBeNull();
	await using reopened = opened(await document('a', undefined, home).open());
	const list = reopened.collection('tasks');
	expect(list.get('one')).toEqual({
		fields: { done: true },
		body: 'Remote',
	});
	expect(read(stringify(list.get('one')!)).body).toBe('Remote');
	expectOk(list.delete('one'));
	expect(other.get('one')).toBeDefined();
	expect((await sync(reopened, b)).error).toBeNull();
	expect(other.get('one')).toBeUndefined();
});
test('default SQLite files reopen from the explicit legacy directory', () => {
	using home = temporary();
	const cwd = process.cwd();
	process.chdir(home.dir);
	try {
		const db = expectOk(sqlite('example'));
		try {
			expectOk(db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY)'));
		} finally {
			expectOk(db.close());
		}
	} finally {
		process.chdir(cwd);
	}
	using db = new Database(join(home.dir, '.epicenter/sqlite/example.sqlite'), {
		readonly: true,
	});
	expect(db.query('SELECT * FROM items').all()).toEqual([]);
});

test('SQL failures roll back the full transaction and leave the connection usable', () => {
	using home = temporary();
	const options = { directory: join(home.dir, 'custom') };
	expect(sqlite('../outside', options).error?.name).toBe('SqliteFailed');
	const { data: db, error } = sqlite('example', options);
	if (error) throw Error(error.message);
	try {
		expectOk(db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY)'));
		const result = db.transaction((tx) => {
			tx.run('INSERT INTO items VALUES (1)');
			tx.run('INSERT INTO items VALUES (1)');
		});
		expect(result.error?.name).toBe('SqliteFailed');
		expect(expectOk(db.all('SELECT * FROM items'))).toEqual([]);
		const denied = Err({ name: 'Rejected', key: 'one' });
		expect(
			db.transaction((tx) => {
				tx.run('INSERT INTO items VALUES (1)');
				return denied;
			}),
		).toBe(denied);
		expect(
			db.transaction((tx) => {
				tx.run('INSERT INTO items VALUES (1)');
				return db.run('INSERT INTO items VALUES (1)');
			}).error?.name,
		).toBe('SqliteFailed');
		expect(expectOk(db.all('SELECT * FROM items'))).toEqual([]);
		expect(
			db.transaction((tx) => Ok(tx.run('INSERT INTO items VALUES (1)'))),
		).toEqual(Ok(1));
	} finally {
		expectOk(db.close());
	}
});

test('sync without an app handle releases both SQLite writers and keeps a live borrower', async () => {
	using home = temporary();
	const source = document('source', undefined, home),
		target = document('target', undefined, home);
	expect(expectOk(await documents(home))).toEqual([]);
	{
		await using first = opened(await source.open());
		expectOk(first.map('items').set('entry', 'Before'));
	}
	expectOk(await sync(source, target));

	{
		await using targetCopy = opened(
			await document('target', undefined, home).open(),
		);
		expect(targetCopy.map('items').get('entry')).toBe('Before');
		expectOk(targetCopy.map('items').set('entry', 'After'));
	}
	await using live = opened(await source.open());
	expectOk(await pull(source, target));
	expect(live.map('items').get('entry')).toBe('After');
	expectOk(live.map('items').set('entry', 'Still writable'));
});

test('a rejected SQLite append leaves text recoverable and blocks exchange', async () => {
	using home = temporary();
	const source = document('broken', undefined, home);
	expectOk(await opened(await source.open()).close());
	const db = new Database(join(home.dir, '.epicenter/documents/broken.sqlite'));
	try {
		// Opening compacts into an empty log. Only reject subsequent appends.
		db.run(
			"CREATE TRIGGER reject_append BEFORE INSERT ON updates WHEN EXISTS(SELECT 1 FROM updates) BEGIN SELECT RAISE(ABORT, 'No space'); END",
		);
	} finally {
		db.close();
	}
	const live = opened(await source.open());
	const states: string[] = [];
	live.onSaveStateChange((state) => states.push(state.status));
	expect(live.map('items').set('entry', 'Keep me').error?.name).toBe(
		'StorageFailed',
	);
	expect(states).toEqual(['failed']);
	expect(live.map('items').get('entry')).toBe('Keep me');
	expect((await live.whenSaved()).error?.name).toBe('StorageFailed');
	expect(
		(await sync(source, document('dest', undefined, home))).error?.name,
	).toBe('StorageFailed');
	expectOk(await live.retrySave());
	expect(states).toEqual(['failed', 'saved']);
	expectOk(await live.close());
	expect((await live.retrySave()).error?.name).toBe('DocumentClosed');
	await using reopened = opened(await source.open());
	expect(reopened.map('items').get('entry')).toBe('Keep me');
});

test('backup compaction cannot persist a rejected edit', async () => {
	using home = temporary();
	const path = join(home.dir, 'backup.sqlite');
	(await openStored(path)).close();
	const db = new Database(path);
	db.run(
		"CREATE TRIGGER reject_append BEFORE INSERT ON updates WHEN (SELECT COUNT(*) FROM updates) > 1024 BEGIN SELECT RAISE(ABORT, 'No space'); END",
	);
	db.close();
	let store!: Awaited<ReturnType<typeof openStored>>;
	const backup = yjsPool(async () => {
		store = await openStored(path);
		return store;
	}).document('backup');
	const handle = opened(await backup.open());
	for (let i = 0; i < 1024; i++) expectOk(handle.map('items').set('entry', i));
	expect(handle.map('items').set('entry', 'rejected').error?.name).toBe(
		'StorageFailed',
	);
	expect(() => store.compactIfNeeded()).toThrow();
	expect((await handle.close()).error?.name).toBe('StorageFailed');
	await using reopened = opened(await backup.open());
	expect(reopened.map('items').get('entry')).toBe(1023);
});

test('two offline drawing apps merge arbitrary roots and reopen SQLite without Markdown', async () => {
	using left = temporary(),
		right = temporary();
	const a = document('board', undefined, left),
		b = document('board', undefined, right);
	for (const [ref, key] of [
		[a, 'Line'],
		[b, 'line'],
	] as const) {
		await using handle = opened(await ref.open());
		expectOk(handle.map('shapes').set(key, [3, 4]));
		expectOk(handle.map('layers').set('.active', 1));
		expect('doc' in handle).toBe(false);
		expect('apply' in handle).toBe(false);
	}
	expectOk(await sync(a, b));
	expect(expectOk(await documents(left))).toEqual(['board']);
	for (const ref of [a, b]) {
		await using handle = opened(await ref.open());
		expect(
			handle
				.map('shapes')
				.entries()
				.map(([key]) => key)
				.sort(),
		).toEqual(['Line', 'line']);
		expect(handle.map('layers').get('.active')).toBe(1);
	}
});

test('reopening one snapshot keeps its row and exclusive lock, and persists a deletion-only fill', async () => {
	using home = temporary();
	const path = join(home.dir, 'board.sqlite');
	const first = await openStored(path, (doc) => {
		doc.get('dots', 'dots').setAttr('one', true);
	});
	first.close();
	const db = new Database(path);
	db.run(
		"CREATE TRIGGER refuse_rewrite BEFORE DELETE ON updates BEGIN SELECT RAISE(ABORT,'Unnecessary rewrite'); END",
	);
	db.close();
	const reader = await openStored(path);
	try {
		expect(reader.doc.get('dots', 'dots').getAttr('one')).toBe(true);
		await expect(openStored(path)).rejects.toThrow('already open');
	} finally {
		reader.close();
	}
	const unlocked = new Database(path);
	unlocked.run('DROP TRIGGER refuse_rewrite');
	unlocked.close();
	const edited = await openStored(path, async (doc) => {
		await Promise.resolve();
		doc.get('dots', 'dots').deleteAttr('one');
	});
	edited.close();
	const last = await openStored(path);
	try {
		expect(last.doc.get('dots', 'dots').getAttr('one')).toBeUndefined();
	} finally {
		last.close();
	}
});

test.each(['map', 'text', 'collection'])(
	'a failed %s append blocks all edits until retry persists the change',
	async (kind) => {
		using home = temporary();
		const ref = document('board', undefined, home);
		async function open() {
			const opened = await ref.open();
			if (opened.error) throw Error(opened.error.message);
			return opened.data;
		}
		expectOk(await (await open()).close());
		const db = new Database(
			join(home.dir, '.epicenter/documents/board.sqlite'),
		);
		try {
			db.run(
				"CREATE TRIGGER reject_append BEFORE INSERT ON updates WHEN EXISTS(SELECT 1 FROM updates) BEGIN SELECT RAISE(ABORT, 'No space'); END",
			);
		} finally {
			db.close();
		}
		const board = await open();
		const shapes = board.map('shapes');
		const caption = board.text('caption');
		const result =
			kind === 'map'
				? shapes.set('circle', [3, 4])
				: kind === 'text'
					? caption.replace('', 'A circle')
					: board.collection('labels').set('label', { x: 1 });
		expect(result.error?.name).toBe('StorageFailed');
		expect('doc' in board).toBe(false);
		expect((await board.whenSaved()).error?.name).toBe('StorageFailed');
		const expected = kind === 'text' ? 'A circle' : '';
		expect(caption.read()).toBe(expected);
		expect(caption.replace(expected, 'oops').error?.name).toBe('StorageFailed');
		expect(shapes.delete('circle').error?.name).toBe('StorageFailed');
		expect(board.collection('labels').set('a', { x: 1 }).error?.name).toBe(
			'StorageFailed',
		);
		expect(
			(await sync(board, document('blocked', undefined, home))).error?.name,
		).toBe('StorageFailed');
		expectOk(await board.retrySave());
		expect(board.saveState.status).toBe('saved');
		expectOk(await board.close());
		await using again = await open();
		expect(again.text('caption').read()).toBe(expected);
		expect(again.collection('labels').get('label')?.fields.x).toBe(
			kind === 'collection' ? 1 : undefined,
		);
		expect(again.map('shapes').entries()).toEqual(
			kind === 'map' ? [['circle', [3, 4]]] : [],
		);
	},
);

test('a collection persists in SQLite and syncs by reference without keeping an editor open', async () => {
	using a = temporary(),
		b = temporary();
	const left = document('layout', undefined, a),
		right = document('layout', undefined, b);
	{
		const result = await left.open();
		if (result.error) throw Error(result.error.message);
		await using handle = result.data;
		const shapes = handle.collection('shapes');
		expectOk(shapes.set('stage', { width: 12, height: 6 }));
		expectOk(shapes.text('stage').insert(0, 'Stage'));
	}
	expectOk(await sync(left, right));
	expect(expectOk(await documents(b))).toEqual(['layout']);
	const opened = await right.open();
	if (opened.error) throw Error(opened.error.message);
	await using handle = opened.data;
	expect(handle.collection('shapes').get('stage')).toEqual({
		fields: { width: 12, height: 6 },
		body: 'Stage',
	});
});

test('Markdown files support validated, independent reads, compare-and-swap writes and conflicts', async () => {
	using home = temporary();
	const schema = { title: field.text({ minLength: 1 }) };
	const records = markdown(
		join(home.dir, '.epicenter/records/lessons'),
		schema,
	);
	const other = markdown(join(home.dir, '.epicenter/records/lessons'), schema);
	const lesson = { fields: { title: 'First' }, body: '你好' };
	const edited = { ...lesson, body: 'Hello' };
	expect(expectOk(await records.get('today'))).toBeNull();
	expectOk(await records.write('today', { base: null, next: lesson }));
	expect(
		read(
			await Bun.file(
				join(home.dir, '.epicenter/records/lessons/today.md'),
			).text(),
		),
	).toMatchObject(lesson);
	expect(expectOk(await other.entries())).toEqual([['today', lesson]]);
	expectOk(await other.write('today', { base: lesson, next: edited }));
	expect(
		(await records.write('today', { base: lesson, next: null })).error,
	).toMatchObject({ name: 'Conflict', current: edited });
	expect(
		(
			await records.write('today', {
				base: edited,
				next: { fields: { title: '' }, body: '' },
			})
		).error?.name,
	).toBe('InvalidWrite');
	expect((await other.get('../today')).error).not.toBeNull();
	expect((await other.get('Today')).error).not.toBeNull();

	expectOk(await records.write('today', { base: edited, next: null }));
	expect(expectOk(await other.entries())).toEqual([]);
	expect(expectOk(await documents(home))).toEqual([]);
});

test('a failed first request binds before sending and survives reopening, even across account switches', async () => {
	using home = temporary();
	const original = document('vocab', undefined, home);
	let sent = 0;
	const peer = (id: string, server = 'https://issuer.example') =>
		handles(
			async () => {
				sent++;
				return new Response(null, { status: 403 });
			},
			new AbortController().signal,
			{ server, id },
		);
	expect((await pull(original, peer('a'))).error?.name).toBe('AccessDenied');
	expect(sent).toBe(1);
	const reopened = document('vocab', undefined, home);
	expect((await sync(reopened, peer('b'))).error?.name).toBe(
		'DestinationMismatch',
	);
	expect(
		(await pull(reopened, peer('a', 'https://other.example'))).error?.name,
	).toBe('DestinationMismatch');
	const unmanaged = document('offline', undefined, home);
	expect((await sync(reopened, unmanaged)).error?.name).toBe(
		'DestinationMismatch',
	);
	const handle = opened(await reopened.open());
	const result = Promise.withResolvers<string | undefined>();
	const stop = keepSynced(
		handle,
		{
			async sync() {
				sent++;
				throw Error('Unexpected exchange');
			},
			async watch() {
				sent++;
				throw Error('Unexpected stream');
			},
		},
		({ error }) => result.resolve(error?.name),
	);
	try {
		expect(await result.promise).toBe('DestinationMismatch');
	} finally {
		stop();
	}
	expectOk(await handle.close());
	expect(sent).toBe(1);
	expect((await pull(reopened, peer('a'))).error?.name).toBe('AccessDenied');
	expect(sent).toBe(2);
	const db = new Database(join(home.dir, '.epicenter/documents/vocab.sqlite'));
	db.run('DELETE FROM metadata');
	db.close();
	expect((await sync(reopened, peer('a'))).error?.name).toBe(
		'DestinationMismatch',
	);
	expect(sent).toBe(2);
});

test('an unmanaged replica cannot later send local history to an OAuth space', async () => {
	using home = temporary();
	const a = document('first', undefined, home);
	const b = document('second', undefined, home);
	expectOk(await sync(a, b));
	const peer = handles(
		async () => {
			throw Error('Unexpected exchange');
		},
		new AbortController().signal,
		{ server: 'https://issuer.example', id: 'a' },
	);
	for (const doc of [a, b])
		expect((await sync(doc, peer)).error?.name).toBe('DestinationMismatch');
});

test('independent roots race safely on a single new Markdown record', async () => {
	using home = temporary();
	const create = (body: string) =>
		markdown(join(home.dir, '.epicenter/records/recipes')).write('tea', {
			base: null,
			next: { fields: {}, body },
		});
	const results = await Promise.all([create('mint'), create('ginger')]);
	expect(results.filter((result) => !result.error)).toHaveLength(1);
	const winner = expectOk(
		await markdown(join(home.dir, '.epicenter/records/recipes')).get('tea'),
	);
	expect(results.find((result) => result.error)?.error).toMatchObject({
		name: 'Conflict',
		current: winner,
	});
});
