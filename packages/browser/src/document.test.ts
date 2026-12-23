import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { expectOk } from 'wellcrafted/testing';

import { documentValues, insertBatch } from './document';
import { local, type Markdown, pull, stringify, sync } from './index';

test('an editor binding can observe the original Yjs node until the record is replaced', async () => {
	const notes = expectOk(await local.document('binding').open());
	const note = { fields: {}, body: 'Hello' };
	expectOk(await notes.set('one', note));
	const node = notes.node('one');
	if (!(node instanceof Y.Node)) throw Error('Expected a native Yjs node');
	let edits = 0;
	const observe = () => {
		edits++;
	};
	node.observe(observe);
	expectOk(await notes.set('one', { body: 'Hello!' }));
	node.unobserve(observe);
	expect(edits).toBe(1);
	expectOk(await notes.delete('one'));
	expect(notes.node('one')).toBeUndefined();
	expectOk(await notes.set('one', note));
	expect(notes.node('one')).not.toBe(node);
});

test('a key identifies the record outside its Markdown, even with id and body fields', async () => {
	const tasks = expectOk(await local.document('tasks').open());
	expect(expectOk(await local.document('tasks').open())).not.toBe(tasks);
	const task = {
		fields: { id: 1, body: 'field', tags: ['read'], owner: { name: 'Ada' } },
		body: '\n---\n\nBuy **milk**.\n',
	} satisfies Markdown;
	const source = stringify(task);
	let updates = 0;
	const off = tasks.subscribe(() => {
		updates++;
	});
	expectOk(await tasks.set('one', task));
	task.fields.tags.push('other');
	const result = tasks.get('one')!;
	expect(result.fields.tags).toEqual(['read']);
	if (Array.isArray(result.fields.tags)) result.fields.tags.push('again');
	expect(stringify(tasks.get('one')!)).toBe(source);
	expect(updates).toBe(1);
	off();
	const original = tasks.node('one');
	expectOk(
		await tasks.set('one', {
			fields: { id: undefined, done: false, owner: null },
		}),
	);
	expect(tasks.node('one')).toBe(original);
	expect(tasks.entries()).toEqual([
		[
			'one',
			{
				fields: { body: 'field', tags: ['read'], done: false, owner: null },
				body: task.body,
			},
		],
	]);
	expect(updates).toBe(1);
	expect(expectOk(await tasks.delete('one'))).toBe(true);
	expect(
		(await tasks.set('one', { fields: { done: true } })).error,
	).not.toBeNull();
	expect(tasks.get('one')).toBeUndefined();
});

test('invalid fields or filename aliases cannot partially mutate the document', async () => {
	const notes = expectOk(await local.document('notes').open());
	const value = { fields: {}, body: 'old' };
	expectOk(await notes.set('É', value));
	expect((await notes.set('e\u0301', value)).error).not.toBeNull();
	expect((await notes.set('../a', value)).error).not.toBeNull();
	expect((await notes.set('missing', { body: 'partial' })).error).toMatchObject(
		{ name: 'IncompleteRecord', key: 'missing' },
	);
	expect(
		(await notes.set('É', { fields: { rating: NaN }, body: 'new' })).error,
	).not.toBeNull();
	expect(
		(await notes.set('É', { fields: { 'a:b': true } })).error,
	).not.toBeNull();
	expect(notes.entries()).toEqual([['É', value]]);
});

test('a checkbox and concurrent editor changes merge on the original node', async () => {
	const open = () =>
		documentValues('fixture', { doc: new Y.Doc(), storageFailed: false });
	const host = open();
	const a = open();
	const b = open();
	expectOk(await a.set('a', { fields: { done: false }, body: 'milk' }));
	expectOk(await sync(a, host));
	expectOk(await pull(b, host));
	a.node('a')!.insert(0, 'Buy ');
	b.node('a')!.insert(4, ' today');
	expectOk(await a.set('a', { fields: { done: true } }));
	expectOk(await sync(a, host));
	expectOk(await sync(b, host));
	expectOk(await pull(a, host));
	expect(a.get('a')).toEqual({
		fields: { done: true },
		body: 'Buy milk today',
	});
	expect(b.entries()).toEqual(a.entries());
});

test('reject rich text and embedded strings before upload or merging into a good replica', async () => {
	for (const invalid of ['format', 'embed']) {
		const bad = new Y.Doc();
		const values = documentValues('fixture', {
			doc: bad,
			storageFailed: false,
			committed: undefined,
		});
		expectOk(await values.set('a', { fields: {}, body: '' }));
		const record = bad.get('records', 'records').getAttr('a');
		if (!(record instanceof Y.Node)) throw Error('Expected a record');
		if (invalid === 'format') record.insert(0, 'abc', { bold: true });
		else record.insert(0, ['abc']);
		expect(() => values.entries()).toThrow('unformatted');
		let calls = 0;
		const localDoc = new Y.Doc();
		const client = documentValues('fixture', {
			doc: localDoc,
			storageFailed: false,
		});
		const invalidPeer = async () => {
			calls++;
			return {
				data: {
					stateVector: Buffer.from(Y.encodeStateVector(bad)).toString('base64'),
					update: Buffer.from(Y.encodeStateAsUpdateV2(bad)).toString('base64'),
				},
				error: null,
			};
		};
		expect((await pull(client, invalidPeer)).error?.message).toContain(
			'unformatted',
		);
		expect(client.entries()).toEqual([]);
		expectOk(await client.set('b', { fields: {}, body: '' }));
		const other = localDoc.get('records', 'records').getAttr('b');
		if (!(other instanceof Y.Node)) throw Error('Expected a record');
		other.insert(0, [new Y.Node('paragraph')]);
		expect((await sync(client, invalidPeer)).error?.message).toContain(
			'unformatted',
		);
		expect(calls).toBe(1);
	}
});

test('a failed device commit is visible to the editor and prevents later writes', async () => {
	const store = {
		doc: new Y.Doc(),
		storageFailed: false,
		committed: async () => {
			store.storageFailed = true;
		},
	};
	const doc = documentValues('fixture', store);
	expect(
		(await doc.set('id', { fields: {}, body: 'save me' })).error?.message,
	).toContain('Local save failed');
	expect((await doc.committed()).error).toMatchObject({
		name: 'StorageFailed',
	});
	expect((await doc.delete('id')).error).not.toBeNull();
	expect(doc.get('id')?.body).toBe('save me');
});

test('batch insertion includes deleted history even when the destination looks empty', async () => {
	const doc = documentValues('fixture', {
		doc: new Y.Doc(),
		storageFailed: false,
	});
	for (let n = 0; n < 80; n++)
		expectOk(await doc.set('old-' + n, { fields: {}, body: 'x' }));
	for (const [key] of doc.entries()) expectOk(await doc.delete(key));
	expect(doc.entries()).toEqual([]);
	let notifications = 0;
	doc.subscribe(() => {
		notifications++;
	});
	const small = { fields: {}, body: 'new' };
	expect(
		(
			await insertBatch(doc, [
				['new', { fields: {}, body: 'a'.repeat(524134) }],
			])
		).error?.message,
	).toContain('512 KiB');
	expect(
		(
			await insertBatch(doc, [
				['a', small],
				['a', small],
			])
		).error?.message,
	).toContain('in use');
	expect(doc.entries()).toEqual([]);
	expect(notifications).toBe(0);
	expectOk(
		await insertBatch(doc, [
			['a', small],
			['b', small],
		]),
	);
	expect(notifications).toBe(1);
	expect(doc.entries()).toEqual([
		['a', small],
		['b', small],
	]);
});

test('a reply arriving after a failed local commit cannot enter the document', async () => {
	const remote = new Y.Doc();
	expectOk(
		await documentValues('fixture', { doc: remote, storageFailed: false }).set(
			'remote',
			{
				fields: {},
				body: 'Late reply',
			},
		),
	);
	const store = { doc: new Y.Doc(), storageFailed: false };
	const handle = documentValues('fixture', store);
	expect(
		(
			await pull(handle, async () => {
				store.storageFailed = true;
				return {
					data: {
						stateVector: Buffer.from(Y.encodeStateVector(remote)).toString(
							'base64',
						),
						update: Buffer.from(Y.encodeStateAsUpdateV2(remote)).toString(
							'base64',
						),
					},
					error: null,
				};
			})
		).error?.message,
	).toContain('Local save failed');
	expect(handle.entries()).toEqual([]);
});

test('512 KiB syncs exactly, larger offline edits stay editable until reduced', async () => {
	const limit = 512 * 1024;
	let sent = 0;
	const handle = documentValues('fixture', {
		doc: new Y.Doc(),
		storageFailed: false,
	});
	const { handles } = await import('./cloud-client');
	const server = new Y.Doc();
	const remote = handles(async (_, init) => {
		const { stateVector, update } = JSON.parse(String(init.body));
		if (update) {
			sent++;
			Y.applyUpdateV2(server, Buffer.from(update, 'base64'));
		}
		return Response.json({
			stateVector: Buffer.from(Y.encodeStateVector(server)).toString('base64'),
			update: Buffer.from(
				Y.encodeStateAsUpdateV2(server, Buffer.from(stateVector, 'base64')),
			).toString('base64'),
		});
	});
	expectOk(await pull(handle, remote));
	expectOk(
		await handle.set('a', { fields: {}, body: 'x'.repeat(limit - 256) }),
	);
	const node = handle.node('a')!;
	node.insert(node.length, 'x'.repeat(limit - handle.encodedSize()));
	expect(handle.encodedSize()).toBe(limit);
	expectOk(await sync(handle, remote));
	node.insert(node.length, 'y');
	expect(handle.encodedSize()).toBe(limit + 1);
	expect((await sync(handle, remote)).error).toMatchObject({
		name: 'DocumentTooLarge',
		status: 413,
	});
	expect(sent).toBe(1);
	expect(handle.get('a')?.body.endsWith('y')).toBe(true);
	expectOk(await handle.set('a', { body: 'recovered' }));
	expectOk(await sync(handle, remote));
	expect(sent).toBe(2);
});
