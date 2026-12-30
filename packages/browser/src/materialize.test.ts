import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { expectOk } from 'wellcrafted/testing';

import { localDoc } from '../../core/dist/document/replica.js';
import { local, materialize, read } from './index';

test('sessions share changes without exposing a document or raw update methods', async () => {
	const notebook = local.document('private');
	const left = expectOk(await notebook.open());
	await using right = expectOk(await notebook.open());
	for (const key of ['doc', 'node', 'apply', 'state'])
		expect(key in left).toBe(false);
	const tasks = left.collection('tasks');
	expectOk(tasks.set('a', { done: false }));
	const body = tasks.text('a');
	expectOk(await left.close());
	expect(materialize(left).error?.name).toBe('DocumentClosed');
	expect(body.insert(0, 'late').error?.name).toBe('DocumentClosed');
	expect(right.collection('tasks').get('a')?.body).toBe('');
});

test('an index keeps its path when a root gains named children', async () => {
	await using handle = expectOk(await local.document('workspace').open());
	const root = localDoc(handle).get('settings');
	root.setAttr('language', 'en');
	root.setAttr('theme', 'dark');
	const path = 'workspace/settings/index.md';
	const before = expectOk(materialize(handle)).get(path)!;
	expect(read(before).fields).toEqual({ theme: 'dark', language: 'en' });
	for (const key of ['index', 'INDEX', '../file', 'file']) {
		const row = new Y.Node('item');
		root.setAttr(key, row);
		row.insert(0, key);
	}
	const files = expectOk(materialize(handle));
	expect(files.size).toBe(5);
	expect(files.get(path)).toBe(before);
	expect(read(files.get('workspace/settings/file.md')!).body).toBe('file');
	for (const file of files.keys())
		expect(file).toMatch(/^workspace\/settings\/[a-z0-9~]+\.md$/);
});

test('nested note content and formatting export without mutating the document', async () => {
	await using handle = expectOk(await local.document('notebook').open());
	const note = new Y.Node('note');
	localDoc(handle).get('notes').setAttr('shopping', note);
	note.setAttr('pinned', true);
	note.insert(0, 'Buy milk');
	const details = note.setAttr('details', new Y.Node('details'));
	details.insert(0, 'Cold', { bold: true });
	const before = Y.encodeStateAsUpdateV2(localDoc(handle));
	const files = expectOk(materialize(handle));
	const content = read(files.get('notebook/notes/shopping.md')!);
	expect(content.body).toBe('Buy milk');
	expect(content.fields.pinned).toBe(true);
	expect(JSON.stringify(content.fields.details)).toContain('"bold":true');
	expect(Y.encodeStateAsUpdateV2(localDoc(handle))).toEqual(before);
	note.format(0, 3, { bold: true });
	expect(
		expectOk(materialize(handle)).get('notebook/notes/shopping.md'),
	).toContain('"bold": true');
});
