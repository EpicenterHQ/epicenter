import { expect, test } from 'bun:test';

import * as Y from '@y/y';

import { connectedValues, documentValues } from './document';
import { local, type Markdown, stringify } from './index';

test('a key identifies the record outside its Markdown, even with id and body fields', async () => {
	const tasks = await local.document('tasks');
	expect(await local.document('tasks')).toBe(tasks);
	const task = {
		fields: { id: 1, body: 'field', tags: ['read'], owner: { name: 'Ada' } },
		body: '\n---\n\nBuy **milk**.\n',
	} satisfies Markdown;
	const source = stringify(task);
	let updates = 0;
	const off = tasks.subscribe(() => {
		updates++;
	});
	await tasks.set('one', task);
	task.fields.tags.push('other');
	const result = tasks.get('one')!;
	expect(result.fields.tags).toEqual(['read']);
	if (Array.isArray(result.fields.tags)) result.fields.tags.push('again');
	expect(stringify(tasks.get('one')!)).toBe(source);
	expect(updates).toBe(1);
	off();
	const original = tasks.node('one');
	await tasks.set('one', {
		fields: { id: undefined, done: false, owner: null },
	});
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
	expect(await tasks.delete('one')).toBe(true);
	await expect(tasks.set('one', { fields: { done: true } })).rejects.toThrow();
	expect(tasks.get('one')).toBeUndefined();
});

test('invalid fields or filename aliases cannot partially mutate the document', async () => {
	const notes = await local.document('notes');
	const value = { fields: {}, body: 'old' };
	await notes.set('É', value);
	await expect(notes.set('e\u0301', value)).rejects.toThrow();
	await expect(notes.set('../a', value)).rejects.toThrow();
	await expect(
		notes.set('É', { fields: { rating: NaN }, body: 'new' }),
	).rejects.toThrow();
	await expect(notes.set('É', { fields: { 'a:b': true } })).rejects.toThrow();
	expect(notes.entries()).toEqual([['É', value]]);
});

test('a checkbox and concurrent editor changes merge on the original node', async () => {
	const host = new Y.Doc();
	const open = () =>
		connectedValues(
			{ doc: new Y.Doc(), storageFailed: false },
			async ({ update }) => {
				if (update) Y.applyUpdateV2(host, Buffer.from(update, 'base64'));
				return Buffer.from(Y.encodeStateAsUpdateV2(host)).toString('base64');
			},
		);
	const a = open();
	const b = open();
	await a.set('a', { fields: { done: false }, body: 'milk' });
	await a.sync();
	await b.refresh();
	a.node('a')!.insert(0, 'Buy ');
	b.node('a')!.insert(4, ' today');
	await a.set('a', { fields: { done: true } });
	await a.sync();
	await b.sync();
	await a.refresh();
	expect(a.get('a')).toEqual({
		fields: { done: true },
		body: 'Buy milk today',
	});
	expect(b.entries()).toEqual(a.entries());
});

test('reject rich text and embedded strings before upload or merging into a good replica', async () => {
	for (const invalid of ['format', 'embed']) {
		const bad = new Y.Doc();
		const values = documentValues({
			doc: bad,
			storageFailed: false,
			committed: undefined,
		});
		await values.set('a', { fields: {}, body: '' });
		const record = bad.get('records', 'records').getAttr('a');
		if (!(record instanceof Y.Node)) throw Error('Expected a record');
		if (invalid === 'format') record.insert(0, 'abc', { bold: true });
		else record.insert(0, ['abc']);
		expect(() => values.entries()).toThrow('unformatted');
		let calls = 0;
		const localDoc = new Y.Doc();
		const client = connectedValues(
			{ doc: localDoc, storageFailed: false },
			async () => {
				calls++;
				return Buffer.from(Y.encodeStateAsUpdateV2(bad)).toString('base64');
			},
		);
		await expect(client.refresh()).rejects.toThrow('unformatted');
		expect(client.entries()).toEqual([]);
		await client.set('b', { fields: {}, body: '' });
		const other = localDoc.get('records', 'records').getAttr('b');
		if (!(other instanceof Y.Node)) throw Error('Expected a record');
		other.insert(0, [new Y.Node('paragraph')]);
		await expect(client.sync()).rejects.toThrow('unformatted');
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
	const doc = documentValues(store);
	await expect(doc.set('id', { fields: {}, body: 'save me' })).rejects.toThrow(
		'Local save failed',
	);
	await expect(doc.committed()).rejects.toThrow();
	await expect(doc.delete('id')).rejects.toThrow();
	expect(doc.get('id')?.body).toBe('save me');
});

test('batch insertion includes deleted history even when the destination looks empty', async () => {
	const doc = connectedValues(
		{ doc: new Y.Doc(), storageFailed: false },
		async () => {
			throw Error('Unexpected network request');
		},
	);
	for (let n = 0; n < 80; n++)
		await doc.set('old-' + n, { fields: {}, body: 'x' });
	for (const [key] of doc.entries()) await doc.delete(key);
	expect(doc.entries()).toEqual([]);
	let notifications = 0;
	doc.subscribe(() => {
		notifications++;
	});
	const small = { fields: {}, body: 'new' };
	await expect(
		doc.insert([['new', { fields: {}, body: 'a'.repeat(524134) }]]),
	).rejects.toThrow('512 KiB');
	await expect(
		doc.insert([
			['a', small],
			['a', small],
		]),
	).rejects.toThrow('in use');
	expect(doc.entries()).toEqual([]);
	expect(notifications).toBe(0);
	await doc.insert([
		['a', small],
		['b', small],
	]);
	expect(notifications).toBe(1);
	expect(doc.entries()).toEqual([
		['a', small],
		['b', small],
	]);
});

test('a reply arriving after a failed local commit cannot enter the document', async () => {
	const remote = new Y.Doc();
	await documentValues({ doc: remote, storageFailed: false }).set('remote', {
		fields: {},
		body: 'Late reply',
	});
	const store = { doc: new Y.Doc(), storageFailed: false };
	const handle = connectedValues(store, async () => {
		store.storageFailed = true;
		return Buffer.from(Y.encodeStateAsUpdateV2(remote)).toString('base64');
	});
	await expect(handle.refresh()).rejects.toThrow('Local save failed');
	expect(handle.entries()).toEqual([]);
});

test('512 KiB syncs exactly, larger offline edits stay editable until reduced', async () => {
	const limit = 512 * 1024;
	let sent = 0;
	const handle = connectedValues(
		{ doc: new Y.Doc(), storageFailed: false },
		async ({ update }) => {
			sent++;
			return update!;
		},
	);
	await handle.set('a', { fields: {}, body: 'x'.repeat(limit - 256) });
	const node = handle.node('a')!;
	node.insert(node.length, 'x'.repeat(limit - handle.capacity().bytes));
	expect(handle.capacity()).toEqual({ bytes: limit, limit });
	await handle.sync();
	node.insert(node.length, 'y');
	expect(handle.capacity().bytes).toBe(limit + 1);
	await expect(handle.sync()).rejects.toMatchObject({
		name: 'DocumentTooLarge',
		status: 413,
	});
	expect(sent).toBe(1);
	expect(handle.get('a')?.body.endsWith('y')).toBe(true);
	await handle.set('a', { body: 'recovered' });
	await handle.sync();
	expect(sent).toBe(2);
});
