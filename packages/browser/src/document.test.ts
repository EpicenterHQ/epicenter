import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { expectOk } from 'wellcrafted/testing';

import { yjsHandle } from '../../core/dist/document/replica.js';
import { pull, sync } from './index';

test('a failed device commit is visible to the editor and prevents later writes', async () => {
	const store = {
		doc: new Y.Doc(),
		storageFailed: false,
		committed: async () => {
			store.storageFailed = true;
		},
	};
	const doc = yjsHandle('fixture', store);
	expectOk(doc.map('drafts').set('id', 'save me'));
	expect((await doc.whenSaved()).error).toMatchObject({
		name: 'StorageFailed',
	});
	expect((await doc.map('drafts').delete('id')).error).not.toBeNull();
	expect(doc.map('drafts').get('id')).toBe('save me');
});

test('a reply arriving after a failed local commit cannot enter the document', async () => {
	const remote = new Y.Doc();
	remote.get('drafts', 'drafts').setAttr('remote', 'Late reply');
	const store = { doc: new Y.Doc(), storageFailed: false };
	const handle = yjsHandle('fixture', store);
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
	expect(handle.map('drafts').entries()).toEqual([]);
});

test('4 MiB syncs exactly, larger offline edits stay editable until reduced', async () => {
	const limit = 4 * 1024 * 1024;
	let sent = 0;
	const handle = yjsHandle('fixture', {
		doc: new Y.Doc(),
		storageFailed: false,
	});
	const { handles } = await import('@epicenter/core/adapter');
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
	const text = handle.text('body');
	expectOk(text.insert(0, 'x'.repeat(limit - 256)));
	expectOk(
		text.insert(text.read().length, 'x'.repeat(limit - handle.encodedSize())),
	);
	expect(handle.encodedSize()).toBe(limit);
	expectOk(await sync(handle, remote));
	expectOk(text.insert(text.read().length, 'y'));
	expect(handle.encodedSize()).toBe(limit + 1);
	expect((await sync(handle, remote)).error).toMatchObject({
		name: 'DocumentTooLarge',
		status: 413,
	});
	expect(sent).toBe(1);
	expect(text.read().endsWith('y')).toBe(true);
	expectOk(text.replace(text.read(), 'recovered'));
	expectOk(await sync(handle, remote));
	expect(sent).toBe(2);
});
