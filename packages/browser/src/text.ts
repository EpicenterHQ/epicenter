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

// All offsets refer to the same input. Retain unchanged spans so concurrent
// edits inside them keep their anchors, even in a multi-cursor transaction.
export function prepareRanges(
	node: Y.Node,
	expected: string,
	changes: readonly { from: number; to: number; insert: string }[],
) {
	const delta = node.change;
	let offset = 0;
	function boundary(index: number) {
		return (
			Number.isSafeInteger(index) &&
			index >= 0 &&
			index <= expected.length &&
			!/[\uD800-\uDBFF]/.test(expected.charAt(index - 1))
		);
	}
	for (const { from, to, insert } of changes) {
		if (
			!boundary(from) ||
			!boundary(to) ||
			from < offset ||
			to < from ||
			typeof insert !== 'string' ||
			/\p{Cs}/u.test(insert)
		)
			throw Error('Invalid text range.');
		if (from > offset) delta.retain(from - offset);
		if (to > from) delta.delete(to - from);
		if (insert) delta.insert(insert);
		offset = to;
	}
	return () => node.applyDelta(delta);
}
