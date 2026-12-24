import type * as Y from '@y/y';
import { simpleDiffString } from 'lib0/diff';

export function plainText(node: Y.Node) {
	let text = '';
	// String embeds and formatting must stay under their editor's control.
	for (const op of node.toDelta().children) {
		if (op.type !== 'insert' || typeof op.insert !== 'string' || op.format)
			throw Error('Expected unformatted text.');
		text += op.insert;
	}
	return text;
}

export function writeText(node: Y.Node, next: string) {
	return replaceText(node, node.toArray().join(''), next);
}

export function replaceText(node: Y.Node, current: string, next: string) {
	const { index, remove, insert } = simpleDiffString(current, next);
	if (remove === 0 && insert === '') return false;
	node.applyDelta(node.change.retain(index).delete(remove).insert(insert));
	return true;
}
