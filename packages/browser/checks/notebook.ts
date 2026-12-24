import { local, sync } from '@epicenter/browser';
import { unwrap } from 'wellcrafted/result';

import { editNote } from './codemirror';
const notebook = local.document('notebook'),
	copy = local.document('copy');
const session = unwrap(await notebook.open());
const notes = session.collection('notes');
if (!notes.get('one')) {
	unwrap(notes.set('one', { title: 'Test' }));
	unwrap(notes.text('one').insert(0, 'a middle z'));
}
const drafts: string[] = [];
const { view } = editNote(session, 'one', document.body, (d) => drafts.push(d));
export async function merge() {
	const peer = unwrap(await copy.open());
	unwrap(await sync(notebook, copy));
	const other = peer.collection('notes').text('one');
	let changes = 0;
	session.subscribe(() => changes++);
	view.dispatch({
		changes: [
			{ from: 0, to: 1, insert: 'A' },
			{ from: 9, to: 10, insert: 'Z' },
		],
	});
	unwrap(other.insert(4, '!'));
	unwrap(await sync(notebook, copy));
	const merged = view.state.doc.toString();
	const received = other.read();
	view.dispatch({ selection: { anchor: 3 } });
	unwrap(other.insert(0, '📘'));
	unwrap(await sync(notebook, copy));
	const cursor = view.state.selection.main.head;
	const count = changes;
	unwrap(await peer.close());
	return { merged, received, cursor, count, drafts };
}
export async function saved() {
	unwrap(await session.whenSaved());
	return notes.text('one').read();
}
export async function remove() {
	unwrap(notes.delete('one'));
	unwrap(await session.close());
	return drafts;
}
