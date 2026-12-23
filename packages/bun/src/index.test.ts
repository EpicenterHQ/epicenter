import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sync as browserSync } from '@epicenter/browser';
import * as Y from '@y/y';
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import { pull, read, sync } from './index.js';
import { connectWith, localFor } from './internal.js';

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
		expect((await home.local.document(name)).error).not.toBeNull();
	expect(expectOk(await home.local.documents())).toEqual([]);
	const [first, second] = await Promise.all([
		home.local.document('a'),
		home.local.document('a'),
	]);
	const a = expectOk(first),
		again = expectOk(second);
	expect(a).toBe(again);
	expect(a.name).toBe('a');
	using b = expectOk(await home.local.document('b'));
	expect(expectOk(await home.local.documents())).toEqual(['a', 'b']);
	expectOk(await a.set('one', { fields: { done: false }, body: 'Local' }));
	expectOk(await browserSync(a, b));
	expectOk(await a.set('one', { fields: { done: true } }));
	expectOk(await b.set('one', { body: 'Remote' }));
	expect((await pull(b, a)).error).toBeNull();
	expect(a.get('one')?.body).toBe('Local');
	expect(b.get('one')?.fields.done).toBe(true);
	expect((await sync(a, b)).error).toBeNull();
	a.close();
	expect((await a.delete('one')).error).not.toBeNull();
	using reopened = expectOk(await home.local.document('a'));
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
	const draft = expectOk(await home.local.document('tasks'));
	expectOk(await draft.set('one', { fields: {}, body: 'unsent' }));
	const reader = expectOk(await client('read'));
	expect(calls).toEqual([]);
	expect(expectOk(await reader.documents())).toEqual(['tasks']);
	using snapshot = expectOk(await reader.snapshot('tasks'));
	expect(snapshot.entries()).toEqual([]);
	expect('set' in snapshot).toBe(false);
	expect('node' in snapshot).toBe(false);
	expect((await sync(draft, reader)).error?.name).toBe('AccessDenied');
	expect((await pull(draft, reader)).error?.name).toBe('AccessDenied');
	expect(calls).toEqual(['collections', 'pull']);
	draft.close();
	using reopened = expectOk(await home.local.document('tasks'));
	expect(reopened.get('one')?.body).toBe('unsent');
	expect((await sync(reopened, account)).error).toBeNull();
	using current = expectOk(await reader.snapshot('tasks'));
	expect(current.get('one')?.body).toBe('unsent');
	expect(snapshot.entries()).toEqual([]);
	expect(expectOk(await home.local.documents())).toEqual(['tasks']);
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
