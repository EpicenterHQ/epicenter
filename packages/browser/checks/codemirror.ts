// An application-side CodeMirror 6 adapter. Only the check depends on CodeMirror.
import { Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { DocumentHandle } from '@epicenter/browser';
import { simpleDiffString } from 'lib0/diff';

export function editNote(
	session: DocumentHandle,
	id: string,
	parent: HTMLElement,
	onConflict: (draft: string) => void,
) {
	const body = session.collection('notes').text(id);
	let writing = false;
	let stopped = false;
	const view = new EditorView({
		parent,
		doc: body.read(),
		extensions: [
			EditorView.updateListener.of((update) => {
				if (
					stopped ||
					!update.docChanged ||
					update.transactions.every((tr) => tr.annotation(Transaction.remote))
				)
					return;
				const edits: { from: number; to: number; insert: string }[] = [];
				update.changes.iterChanges((from, to, _start, _end, text) =>
					edits.push({ from, to, insert: text.toString() }),
				);
				writing = true;
				try {
					const result = body.replace(update.startState.doc.toString(), edits);
					if (result.error) conflict();
				} finally {
					writing = false;
				}
			}),
		],
	});
	function conflict() {
		stopped = true;
		onConflict(view.state.doc.toString());
	}
	const stop = session.subscribe(() => {
		if (writing || stopped) return;
		let incoming;
		try {
			incoming = body.read();
		} catch {
			conflict();
			return;
		}
		const current = view.state.doc.toString();
		if (current === incoming) return;
		const { index, remove, insert } = simpleDiffString(current, incoming);
		view.dispatch({
			changes: { from: index, to: index + remove, insert },
			annotations: [
				Transaction.remote.of(true),
				Transaction.addToHistory.of(false),
			],
		});
	});
	function destroy() {
		stopped = true;
		stop();
		session.signal.removeEventListener('abort', destroy);
		view.destroy();
	}
	session.signal.addEventListener('abort', destroy, { once: true });
	return { view, destroy };
}
