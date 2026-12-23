import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sync as browserSync } from '@epicenter/browser';
import * as Y from '@y/y';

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
		await expect(home.local.document(name)).rejects.toThrow();
	const [a, again] = await Promise.all([
		home.local.document('a'),
		home.local.document('a'),
	]);
	expect(a).toBe(again);
	using b = await home.local.document('b');
	await a.set('one', { fields: { done: false }, body: 'Local' });
	await browserSync(a, b);
	await a.set('one', { fields: { done: true } });
	await b.set('one', { body: 'Remote' });
	await pull(b, a);
	expect(a.get('one')?.body).toBe('Local');
	expect(b.get('one')?.fields.done).toBe(true);
	await sync(a, b);
	a.close();
	await expect(a.delete('one')).rejects.toThrow();
	using reopened = await home.local.document('a');
	expect(reopened.get('one')).toEqual({
		fields: { done: true },
		body: 'Remote',
	});
	await reopened.materialize(join(home.dir, 'export'));
	expect(
		read(await Bun.file(join(home.dir, 'export/one.md')).text()).body,
	).toBe('Remote');
	await reopened.delete('one');
	expect(b.get('one')).toBeDefined();
	await sync(reopened, b);
	expect(b.get('one')).toBeUndefined();
});
test('a reference does no document I/O and a read grant cannot see or upload a script draft', async () => {
	using home = temporary();
	const destination = {
		account: 'a'.repeat(32),
		origin: 'https://tasks.example',
	};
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
	const remote = (await client('edit')).document('tasks');
	const first = await home.local.document(remote);
	await first.set('one', { fields: {}, body: 'unsent' });
	first.close();
	const fresh = (await client('edit')).document('tasks');
	using draft = await home.local.document(fresh);
	expect(draft.get('one')?.body).toBe('unsent');
	const readonly = (await client('read')).document('tasks');
	using snapshot = await home.local.document(readonly);
	expect(calls).toEqual([]);
	await pull(snapshot, readonly);
	expect(snapshot.entries()).toEqual([]);
	await expect(
		snapshot.set('two', { fields: {}, body: 'blocked' }),
	).rejects.toThrow('Read-only');
	expect(() => snapshot.node('one')).toThrow('Read-only');
	await expect(sync(draft, readonly)).rejects.toMatchObject({
		name: 'AccessDenied',
	});
	expect(calls).not.toContain('sync');
	await sync(draft, fresh);
	await pull(snapshot, readonly);
	expect(snapshot.get('one')?.body).toBe('unsent');
	using guest = await home.local.document('tasks');
	expect(guest.entries()).toEqual([]);
	server.destroy();
});
