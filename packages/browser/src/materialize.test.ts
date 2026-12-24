import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { expectOk } from 'wellcrafted/testing';

import { local, materialize, read } from './index';

test('native edits share one document, while save and close belong to each handle', async () => {
	const ref = local.document('native');
	const left = expectOk(await ref.open());
	const right = expectOk(await ref.open());
	const { doc } = left;
	expect(doc).toBeInstanceOf(Y.Doc);
	expect(right.doc).toBe(doc);
	const tasks = doc.get('tasks');
	tasks.setAttr('a', true);
	expect(right.map('tasks').get('a')).toBe(true);
	const closing = left.close();
	expect(() => left.doc).toThrow();
	expect(materialize(left).error?.name).toBe('DocumentClosed');
	expectOk(await closing);
	expect(doc.isDestroyed).toBe(false);
	// A native reference is shared. It cannot be revoked independently.
	expect(right.doc.get('tasks')).toBe(tasks);
	right.doc.get('tasks').setAttr('b', 2);
	expectOk(await right.whenSaved());
	expectOk(await right.close());
	expect(doc.isDestroyed).toBe(true);
	await using reopened = expectOk(await ref.open());
	expect(reopened.doc).not.toBe(doc);
	expect(reopened.doc.get('tasks').getAttr('b')).toBe(2);
});

test('an index keeps its path when a root gains named children', async () => {
	await using handle = expectOk(await local.document('workspace').open());
	const root = handle.doc.get('settings');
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
	handle.doc.get('notes').setAttr('shopping', note);
	note.setAttr('pinned', true);
	note.insert(0, 'Buy milk');
	const details = note.setAttr('details', new Y.Node('details'));
	details.insert(0, 'Cold', { bold: true });
	const before = handle.state();
	const files = expectOk(materialize(handle));
	const content = read(files.get('notebook/notes/shopping.md')!);
	expect(content.body).toBe('Buy milk');
	expect(content.fields.pinned).toBe(true);
	expect(JSON.stringify(content.fields.details)).toContain('"bold":true');
	expect(handle.state()).toEqual(before);
	note.format(0, 3, { bold: true });
	expect(
		expectOk(materialize(handle)).get('notebook/notes/shopping.md'),
	).toContain('"bold": true');
});
