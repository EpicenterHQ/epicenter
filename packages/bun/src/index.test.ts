import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	type DocumentReference,
	sync as browserSync,
} from '@epicenter/browser';
import { yjsPool } from '@epicenter/browser/internal/document';
import * as Y from '@y/y';
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import { field, pull, read, stringify, sync } from './index.js';
import { connectWith, localFor } from './internal.js';
import { openStored } from './storage.js';

function opened(result: Awaited<ReturnType<DocumentReference['open']>>) {
	if (result.error) throw Error(result.error.message);
	return result.data;
}

function temporary() {
	const dir = mkdtempSync(join(tmpdir(), 'bun-library-'));
	return {
		dir,
		local: localFor(dir),
		[Symbol.dispose]() {
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
test('one editor per file, exchange both ways, pull without sending and reopen after disposal', async () => {
	using home = temporary();
	for (const name of ['', 'A', './tasks', '../tasks', 'a/b', 'a'.repeat(64)])
		expect((await home.local.document(name).open()).error).not.toBeNull();
	expect(expectOk(await home.local.documents())).toEqual([]);
	const [first, second] = await Promise.all([
		home.local.document('a').open(),
		home.local.document('a').open(),
	]);
	const a = opened(first),
		again = opened(second);
	expect(a).not.toBe(again);
	expectOk(await again.close());
	expect(a.name).toBe('a');
	await using b = opened(await home.local.document('b').open());
	expect(expectOk(await home.local.documents())).toEqual(['a', 'b']);
	const tasks = a.collection('tasks');
	const other = b.collection('tasks');
	expectOk(tasks.set('one', { done: false }));
	expectOk(tasks.text('one').insert(0, 'Local'));
	expectOk(await browserSync(a, b));
	expectOk(tasks.update('one', { done: true }));
	expectOk(other.text('one').replace('Local', 'Remote'));
	expectOk(await pull(b, a));
	expect(tasks.get('one')?.body).toBe('Local');
	expect(other.get('one')?.fields.done).toBe(true);
	expect((await sync(a, b)).error).toBeNull();
	expectOk(await a.close());
	expect((await tasks.delete('one')).error).not.toBeNull();
	await using reopened = opened(await home.local.document('a').open());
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
test('connecting does no document I/O and a read grant cannot see or upload a script draft', async () => {
	using home = temporary();
	const destination = {
		account: 'a'.repeat(32),
		origin: 'https://tasks.example',
	};
	let expired = false;
	const calls: string[] = [];
	const server = new Y.Doc();
	const app = 'app-' + 'b'.repeat(32);
	const client = (access: 'read' | 'edit') =>
		connectWith(destination, async () => ({
			data: {
				app,
				access,
				account: destination.account,
				actions: [],
				expires: Date.now() / 1000 + 3600,
				async requestDocumentRemoval() {
					throw Error('Unexpected document removal');
				},
				async requestRecords() {
					throw Error('Unexpected record request');
				},
				async call(action, input) {
					calls.push(action);
					if (expired)
						return Err({ name: 'NeedsConnection', message: 'Grant expired' });
					if (action === 'collections')
						return {
							error: null,
							data: [
								{ kind: 'records', collection: 'files' },
								{ kind: 'document', collection: 'tasks' },
							],
						};
					expect(input?.collection).toBe('tasks');
					if (action === 'document')
						return Ok({
							name: 'tasks',
							generation: 1,
							format: 'yjs',
							state: Buffer.from(Y.encodeStateAsUpdateV2(server)).toString(
								'base64',
							),
						});
					if (typeof input?.update === 'string')
						Y.applyUpdateV2(server, Buffer.from(input.update, 'base64'));
					return {
						error: null,
						data: {
							stateVector: Buffer.from(Y.encodeStateVector(server)).toString(
								'base64',
							),
							update: Buffer.from(Y.encodeStateAsUpdateV2(server)).toString(
								'base64',
							),
						},
					};
				},
			},
			error: null,
		}));
	const account = expectOk(await client('edit'));
	const draft = opened(await home.local.document('tasks').open());
	expectOk(await draft.map('drafts').set('one', 'unsent'));
	const reader = expectOk(await client('read'));
	expect((await reader.removeDocument('tasks')).error?.name).toBe(
		'AccessDenied',
	);
	expect(calls).toEqual([]);
	expect(expectOk(await reader.documents())).toEqual(['tasks']);
	const empty = Buffer.from(Y.encodeStateAsUpdateV2(server));
	const snapshot = expectOk(await reader.snapshot('tasks'));
	expect(snapshot.state).toEqual(empty);
	expect('set' in snapshot).toBe(false);
	expect('node' in snapshot).toBe(false);
	expect((await sync(draft, reader)).error?.name).toBe('AccessDenied');
	expect((await pull(draft, reader)).error).toBeNull();
	expect(calls).toEqual(['collections', 'document', 'pull']);
	expectOk(await draft.close());
	await using reopened = opened(await home.local.document('tasks').open());
	expect(reopened.map('drafts').get('one')).toBe('unsent');
	expect((await sync(reopened, account)).error).toBeNull();
	const current = expectOk(await reader.snapshot('tasks'));
	expect(current.state).toEqual(Buffer.from(Y.encodeStateAsUpdateV2(server)));
	expect(current.state).not.toEqual(empty);
	expect(snapshot.state).toEqual(empty);
	expect(expectOk(await home.local.documents())).toEqual(['tasks']);
	expired = true;
	expect((await reader.documents()).error?.name).toBe('NeedsConnection');
	expect((await reader.snapshot('tasks')).error?.name).toBe('NeedsConnection');
	expect((await sync(reopened, account)).error?.name).toBe('NeedsConnection');
	reader.disconnect();
	expect((await reader.snapshot('tasks')).error).not.toBeNull();
	server.destroy();
});

test('SQL failures roll back the full transaction and leave the connection usable', () => {
	using home = temporary();
	expect(home.local.sqlite('../outside').error?.name).toBe('SqliteFailed');
	const { data: db, error } = home.local.sqlite('example');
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
	const source = home.local.document('source'),
		target = home.local.document('target');
	expect(expectOk(await home.local.documents())).toEqual([]);
	{
		await using first = opened(await source.open());
		expectOk(first.map('items').set('entry', 'Before'));
	}
	expectOk(await sync(source, target));
	const independent = localFor(home.dir);
	{
		await using targetCopy = opened(
			await independent.document('target').open(),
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
	const source = home.local.document('broken');
	expectOk(await opened(await source.open()).close());
	const db = new Database(
		join(home.dir, '.epicenter/documents/yjs/broken.sqlite'),
	);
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
	expect((await sync(source, home.local.document('dest'))).error?.name).toBe(
		'StorageFailed',
	);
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
	const a = left.local.document('board'),
		b = right.local.document('board');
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
	expect(expectOk(await left.local.documents())).toEqual(['board']);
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

test('read-only Yjs snapshot uses the current generation without a local editor', async () => {
	using home = temporary();
	const scene = new Y.Doc();
	scene.get('dots', 'dots').setAttr('x', 25);
	const state = Buffer.from(Y.encodeStateAsUpdateV2(scene)).toString('base64');
	const response = { name: 'board', format: 'yjs', state, generation: 3 };
	const dest = { origin: 'https://canvas.example', account: 'a'.repeat(32) };
	const connection = await connectWith(dest, async () =>
		Ok({
			app: 'app-' + 'b'.repeat(32),
			access: 'read' as const,
			account: dest.account,
			actions: [],
			expires: Date.now() / 1000 + 300,
			async requestDocumentRemoval() {
				throw Error('Unexpected document removal');
			},
			async requestRecords() {
				throw Error('Unexpected record request');
			},
			async call(action, input) {
				expect(action).toBe('document');
				expect(input).toEqual({ collection: 'board' });
				return Ok(response);
			},
		}),
	);
	if (connection.error) throw Error(connection.error.message);
	const remote = connection.data;
	const result = await remote.snapshot('board');
	if (result.error) throw Error(result.error.message);
	expect(result.data.generation).toBe(3);
	expect('materialize' in result.data).toBe(false);
	const copy = Y.createDocFromUpdateV2(result.data.state);
	expect(copy.get('dots', 'dots').getAttr('x')).toBe(25);
	expect(expectOk(await home.local.documents())).toEqual([]);
	response.state = '!';
	expect((await remote.snapshot('board')).error?.name).toBe('ReadFailed');
	response.state = state;
	response.format = 'markdown';
	expect((await remote.snapshot('board')).error?.name).toBe('ReadFailed');
	remote.disconnect();
	expect((await remote.snapshot('board')).error?.name).toBe('Aborted');
	scene.destroy();
	copy.destroy();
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
		const ref = home.local.document('board');
		async function open() {
			const opened = await ref.open();
			if (opened.error) throw Error(opened.error.message);
			return opened.data;
		}
		expectOk(await (await open()).close());
		const db = new Database(
			join(home.dir, '.epicenter/documents/yjs/board.sqlite'),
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
			(await sync(board, home.local.document('blocked'))).error?.name,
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
	const left = a.local.document('layout'),
		right = b.local.document('layout');
	{
		const result = await left.open();
		if (result.error) throw Error(result.error.message);
		await using handle = result.data;
		const shapes = handle.collection('shapes');
		expectOk(shapes.set('stage', { width: 12, height: 6 }));
		expectOk(shapes.text('stage').insert(0, 'Stage'));
	}
	expectOk(await sync(left, right));
	expect(expectOk(await b.local.documents())).toEqual(['layout']);
	const opened = await right.open();
	if (opened.error) throw Error(opened.error.message);
	await using handle = opened.data;
	expect(handle.collection('shapes').get('stage')).toEqual({
		fields: { width: 12, height: 6 },
		body: 'Stage',
	});
});

test('Bun keeps typed Markdown through list, get, write and conflicts', async () => {
	const destination = {
		account: 'a'.repeat(32),
		origin: 'https://notes.example',
	};
	let source = '---\npinned: true\n---\nBuy milk';
	const account = expectOk(
		await connectWith(destination, async () =>
			Ok({
				app: 'app-' + 'b'.repeat(32),
				account: destination.account,
				access: 'edit' as const,
				actions: [],
				expires: Date.now() / 1000 + 60,
				async call() {
					throw Error('Unexpected document operation');
				},
				async requestDocumentRemoval(name, signal) {
					expect(name).toBe('board');
					signal.throwIfAborted();
					return Response.json({ deleted: true, generation: 4 });
				},
				async requestRecords(action, input) {
					const row = { key: 'shop', source };
					if (action === 'list')
						return Response.json({ records: [row], nextCursor: null });
					if (action === 'get') return Response.json(row);
					if (input.base !== source || typeof input.next !== 'string')
						return new Response(null, { status: 400 });
					source = input.next;
					return Response.json({ ok: true });
				},
			}),
		),
	);
	expect(expectOk(await account.removeDocument('board'))).toEqual({
		deleted: true,
		generation: 4,
	});
	const notes = account.records('notes', { pinned: field.boolean() });
	const base = expectOk(await notes.get('shop'));
	if (!base) throw Error('Missing note');
	expect(base.fields.pinned).toBe(true);
	expect(expectOk(await notes.entries())).toEqual([['shop', base]]);
	const next = { fields: { ...base.fields, pinned: false }, body: base.body };
	expectOk(await notes.write('shop', { base, next }));
	expect(source).toBe('---\npinned: false\n---\nBuy milk');
	const result = await notes.write('shop', { base, next: null });
	if (result.error?.name !== 'Conflict') throw Error('Expected conflict');
	expect(result.error.current?.fields.pinned).toBe(false);
	source = '---\npinned: "false"\n---\nBuy milk';
	expect((await notes.get('shop')).error?.name).toBe('InvalidRecord');
	expect((await notes.entries()).error?.name).toBe('InvalidRecord');
	expect(
		expectOk(await account.records('notes').get('shop'))?.fields.pinned,
	).toBe('false');
	account.disconnect();
	expect((await notes.get('shop')).error?.name).toBe('Aborted');
});
