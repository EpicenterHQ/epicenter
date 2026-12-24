import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sync as browserSync } from '@epicenter/browser';
import { documentHandle } from '@epicenter/browser/internal/document';
import * as Y from '@y/y';
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import { pull, read, sync } from './index.js';
import { connectWith, localFor } from './internal.js';
import { openStored } from './storage.js';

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
		expect((await home.local.markdown(name).open()).error).not.toBeNull();
	expect(expectOk(await home.local.documents('markdown'))).toEqual([]);
	const [first, second] = await Promise.all([
		home.local.markdown('a').open(),
		home.local.markdown('a').open(),
	]);
	const a = expectOk(first),
		again = expectOk(second);
	expect(a).not.toBe(again);
	expectOk(await again.close());
	expect(a.name).toBe('a');
	await using b = expectOk(await home.local.markdown('b').open());
	expect(expectOk(await home.local.documents('markdown'))).toEqual(['a', 'b']);
	expectOk(await a.set('one', { fields: { done: false }, body: 'Local' }));
	expectOk(await browserSync(a, b));
	expectOk(await a.set('one', { fields: { done: true } }));
	expectOk(await b.set('one', { body: 'Remote' }));
	expect((await pull(b, a)).error).toBeNull();
	expect(a.get('one')?.body).toBe('Local');
	expect(b.get('one')?.fields.done).toBe(true);
	expect((await sync(a, b)).error).toBeNull();
	expectOk(await a.close());
	expect((await a.delete('one')).error).not.toBeNull();
	await using reopened = expectOk(await home.local.markdown('a').open());
	expect(reopened.get('one')).toEqual({
		fields: { done: true },
		body: 'Remote',
	});
	expectOk(await reopened.materialize(join(home.dir, 'export')));
	expect(
		read(await Bun.file(join(home.dir, 'export/one.md')).text()).body,
	).toBe('Remote');
	expectOk(await reopened.delete('one'));
	expect(b.get('one')).toBeDefined();
	expect((await sync(reopened, b)).error).toBeNull();
	expect(b.get('one')).toBeUndefined();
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
				async call(action, input) {
					calls.push(action);
					if (expired)
						return Err({ name: 'NotStarted', message: 'Grant expired' });
					if (action === 'collections')
						return {
							error: null,
							data: [
								{ kind: 'records', collection: 'files' },
								{ kind: 'document', collection: 'tasks' },
							],
						};
					expect(input?.collection).toBe('tasks');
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
	const draft = expectOk(await home.local.markdown('tasks').open());
	expectOk(await draft.set('one', { fields: {}, body: 'unsent' }));
	const reader = expectOk(await client('read'));
	expect(calls).toEqual([]);
	expect(expectOk(await reader.documents())).toEqual(['tasks']);
	using snapshot = expectOk(await reader.snapshot('tasks'));
	expect(snapshot.entries()).toEqual([]);
	expect('set' in snapshot).toBe(false);
	expect('node' in snapshot).toBe(false);
	expect((await sync(draft, reader)).error?.name).toBe('AccessDenied');
	expect((await pull(draft, reader)).error).toBeNull();
	expect(calls).toEqual(['collections', 'pull', 'pull']);
	expectOk(await draft.close());
	await using reopened = expectOk(await home.local.markdown('tasks').open());
	expect(reopened.get('one')?.body).toBe('unsent');
	expect((await sync(reopened, account)).error).toBeNull();
	using current = expectOk(await reader.snapshot('tasks'));
	expect(current.get('one')?.body).toBe('unsent');
	expect(snapshot.entries()).toEqual([]);
	expect(expectOk(await home.local.documents('markdown'))).toEqual(['tasks']);
	expired = true;
	expect((await reader.documents()).error?.name).toBe('AccessDenied');
	expect((await reader.snapshot('tasks')).error?.name).toBe('AccessDenied');
	expect((await sync(reopened, account)).error?.name).toBe('AccessDenied');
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
	const source = home.local.markdown('source'),
		target = home.local.markdown('target');
	expect(expectOk(await home.local.documents('markdown'))).toEqual([]);
	{
		await using first = expectOk(await source.open());
		expectOk(first.set('entry', { fields: {}, body: 'Before' }));
	}
	expectOk(await sync(source, target));
	const independent = localFor(home.dir);
	{
		await using targetCopy = expectOk(
			await independent.markdown('target').open(),
		);
		expect(targetCopy.get('entry')?.body).toBe('Before');
		expectOk(targetCopy.set('entry', { body: 'After' }));
	}
	await using live = expectOk(await source.open());
	expectOk(await pull(source, target));
	expect(live.get('entry')?.body).toBe('After');
	expectOk(live.set('entry', { body: 'Still writable' }));
});

test('a rejected SQLite append leaves text recoverable and blocks exchange', async () => {
	using home = temporary();
	const source = home.local.markdown('broken');
	expectOk(await expectOk(await source.open()).close());
	const db = new Database(
		join(home.dir, '.epicenter/documents/local/broken.sqlite'),
	);
	try {
		// Opening compacts into an empty log. Only reject subsequent appends.
		db.run(
			"CREATE TRIGGER reject_append BEFORE INSERT ON updates WHEN EXISTS(SELECT 1 FROM updates) BEGIN SELECT RAISE(ABORT, 'No space'); END",
		);
	} finally {
		db.close();
	}
	const live = expectOk(await source.open());
	const states: string[] = [];
	live.onSaveStateChange((state) => states.push(state.status));
	expect(live.set('entry', { fields: {}, body: 'Keep me' }).error?.name).toBe(
		'StorageFailed',
	);
	expect(states).toEqual(['failed']);
	expect(live.get('entry')?.body).toBe('Keep me');
	expect((await live.whenSaved()).error?.name).toBe('StorageFailed');
	expect((await sync(source, home.local.markdown('dest'))).error?.name).toBe(
		'StorageFailed',
	);
	expectOk(await live.retrySave());
	expect(states).toEqual(['failed', 'saved']);
	expectOk(await live.close());
	expect((await live.retrySave()).error?.name).toBe('DocumentClosed');
	await using reopened = expectOk(await source.open());
	expect(reopened.get('entry')?.body).toBe('Keep me');
});

test('custom SQLite and memory handles have the public lifecycle', async () => {
	const { fileDocuments, createMemoryDocument } = await import('./internal');
	using home = temporary();
	const ref = fileDocuments(() => join(home.dir, 'existing.sqlite'))('views');
	const first = expectOk(await ref.open());
	await using second = expectOk(await ref.open());
	await using memory = createMemoryDocument('views');
	for (const doc of [first, memory]) {
		const result = doc.set('a', { fields: {}, body: 'saved' });
		expect(result).not.toBeInstanceOf(Promise);
		expectOk(result);
		expectOk(await doc.retrySave());
		expectOk(await doc.whenSaved());
	}
	expectOk(await first.close());
	expect(second.get('a')?.body).toBe('saved');
	expect(first.delete('a').error?.name).toBe('DocumentClosed');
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
	const store = await openStored(path);
	const handle = documentHandle('backup', store);
	for (let i = 0; i < 1024; i++)
		expectOk(handle.set('entry', { fields: { i }, body: 'saved' }));
	expect(
		handle.set('entry', { fields: {}, body: 'rejected' }).error?.name,
	).toBe('StorageFailed');
	expect(() => store.compactIfNeeded()).toThrow();
	expect((await handle.close()).error?.name).toBe('StorageFailed');
	await using reopened = documentHandle('backup', await openStored(path));
	expect(reopened.get('entry')?.body).toBe('saved');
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
		const opened = await ref.open();
		if (opened.error) throw Error(opened.error.message);
		await using handle = opened.data;
		const doc = new Y.Doc();
		doc.get('shapes', 'shapes').setAttr(key, [3, 4]);
		doc.get('layers', 'layers').setAttr('.active', 1);
		expectOk(handle.apply(Y.encodeStateAsUpdateV2(doc)));
		expect('materialize' in handle).toBe(false);
		doc.destroy();
	}
	expectOk(await sync(a, b));
	expect(expectOk(await left.local.documents('markdown'))).toEqual([]);
	expect(expectOk(await left.local.documents())).toEqual(['board']);
	for (const ref of [a, b]) {
		const opened = await ref.open();
		if (opened.error) throw Error(opened.error.message);
		await using handle = opened.data;
		const doc = Y.createDocFromUpdateV2(handle.state());
		expect([...doc.get('shapes', 'shapes').attrKeys()].sort()).toEqual([
			'Line',
			'line',
		]);
		expect(doc.get('layers', 'layers').getAttr('.active')).toBe(1);
		expect(doc.share.has('records')).toBe(false);
		doc.destroy();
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
			async call(action, input) {
				expect(action).toBe('document');
				expect(input).toEqual({ collection: 'board' });
				return Ok(response);
			},
		}),
	);
	if (connection.error) throw Error(connection.error.message);
	const remote = connection.data;
	const result = await remote.snapshot('board', 'yjs');
	if (result.error) throw Error(result.error.message);
	expect(result.data.generation).toBe(3);
	expect('materialize' in result.data).toBe(false);
	const copy = Y.createDocFromUpdateV2(result.data.state);
	expect(copy.get('dots', 'dots').getAttr('x')).toBe(25);
	expect(expectOk(await home.local.documents())).toEqual([]);
	response.state = '!';
	expect((await remote.snapshot('board', 'yjs')).error?.name).toBe(
		'ReadFailed',
	);
	response.state = state;
	response.format = 'markdown';
	expect((await remote.snapshot('board', 'yjs')).error?.name).toBe(
		'ReadFailed',
	);
	remote.disconnect();
	expect((await remote.snapshot('board', 'yjs')).error?.name).toBe('Aborted');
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

test.each(['map', 'text', 'native'])(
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
		const source = new Y.Doc();
		source.get('shapes', 'shapes').setAttr('wrong', true);
		const bytes = Y.encodeStateAsUpdateV2(source);
		source.destroy();
		expect(board.apply(bytes.slice(0, -1)).error?.name).toBe('InvalidUpdate');
		if (kind === 'native') {
			expect(() => board.doc.get('caption').insert(0, 'A circle')).toThrow();
		} else {
			const result =
				kind === 'map'
					? shapes.set('circle', [3, 4])
					: caption.replace('', 'A circle');
			expect(result.error?.name).toBe('StorageFailed');
		}
		expect(() => board.doc).toThrow();
		expect((await board.whenSaved()).error?.name).toBe('StorageFailed');
		const expected = kind === 'map' ? '' : 'A circle';
		expect(caption.read()).toBe(expected);
		expect(caption.replace(expected, 'oops').error?.name).toBe('StorageFailed');
		expect(shapes.delete('circle').error?.name).toBe('StorageFailed');
		expect(board.collection('labels').set('a', { x: 1 }).error?.name).toBe(
			'StorageFailed',
		);
		expect(board.apply(bytes).error?.name).toBe('StorageFailed');
		expectOk(await board.retrySave());
		expect(board.doc.isDestroyed).toBe(false);
		expectOk(await board.close());
		await using again = await open();
		expect(again.text('caption').read()).toBe(expected);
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
