import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sync as browserSync } from '@epicenter/browser';
import * as Y from '@y/y';

import {
	ConfirmationRequired,
	DocumentError,
	pull,
	read,
	sync,
} from './index.js';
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
		await expect(home.local.document(name)).rejects.toBeInstanceOf(
			DocumentError,
		);
	expect(await home.local.documents()).toEqual([]);
	const [a, again] = await Promise.all([
		home.local.document('a'),
		home.local.document('a'),
	]);
	expect(a).toBe(again);
	expect(a.name).toBe('a');
	await expect(
		a.set('../private', { fields: {}, body: '' }),
	).rejects.toMatchObject({
		detail: { name: 'InvalidRecordKey' },
	});
	expect(a.entries()).toEqual([]);
	using b = await home.local.document('b');
	expect(await home.local.documents()).toEqual(['a', 'b']);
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
test('connecting does no document I/O and a read grant cannot see or upload a script draft', async () => {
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
	const account = await client('edit');
	const draft = await home.local.document('tasks');
	await draft.set('one', { fields: {}, body: 'unsent' });
	const reader = await client('read');
	expect(calls).toEqual([]);
	expect(await reader.documents()).toEqual(['tasks']);
	using snapshot = await reader.snapshot('tasks');
	expect(snapshot.entries()).toEqual([]);
	expect('set' in snapshot).toBe(false);
	expect('node' in snapshot).toBe(false);
	await expect(sync(draft, reader)).rejects.toMatchObject({
		name: 'AccessDenied',
	});
	await expect(pull(draft, reader)).rejects.toMatchObject({
		name: 'AccessDenied',
	});
	const choice = await sync(draft, account).catch((error) => error);
	expect(choice).toBeInstanceOf(ConfirmationRequired);
	expect(calls).toEqual(['collections', 'pull']);
	await choice.approve();
	draft.close();
	using reopened = await home.local.document('tasks');
	expect(reopened.get('one')?.body).toBe('unsent');
	await sync(reopened, await client('edit'));
	using current = await reader.snapshot('tasks');
	expect(current.get('one')?.body).toBe('unsent');
	expect(snapshot.entries()).toEqual([]);
	expect(await home.local.documents()).toEqual(['tasks']);
	reader.disconnect();
	await expect(reader.snapshot('tasks')).rejects.toThrow();
	server.destroy();
});
