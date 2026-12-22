import * as Y from '@y/y';

import { isMarkdown, type Markdown } from '../../core/src/markdown-api.js';

// Phrase spelling is the filename stem, as in Zhongwen's word collection.
export function validKey(key: unknown): key is string {
	return (
		typeof key === 'string' &&
		key.length > 0 &&
		key.trim() === key &&
		!key.startsWith('.') &&
		!/[\\/\p{Cc}\p{Cs}]/u.test(key) &&
		new TextEncoder().encode(key).length <= 240
	);
}

// Compare names without changing the actual key, filename or display text.
export function nameSlot(key: string) {
	return key.normalize('NFC').toLowerCase().normalize('NFC');
}

// A shared node belongs to the editor. Only its plain, detached values go to callers.
export function snapshot(node: Y.Node): Markdown {
	if (node.name !== 'record') throw Error('Expected a record node.');
	let body = '';
	for (const op of node.toDelta().children) {
		// toArray() cannot tell a text run from a string embed or formatted text.
		if (op.type !== 'insert' || typeof op.insert !== 'string' || op.format)
			throw Error('Expected unformatted Markdown characters.');
		body += op.insert;
	}
	const fields = Object.fromEntries(node.attrEntries());
	if (!isMarkdown({ fields, body })) throw Error('Expected JSON front matter.');
	return { fields: JSON.parse(JSON.stringify(fields)), body };
}

export function entries(doc: Y.Doc): [string, Markdown][] {
	const root = doc.get('records', 'records');
	if (
		doc.share.size !== 1 ||
		root.length ||
		doc.store.pendingStructs ||
		doc.store.pendingDs ||
		!doc.store.skips.isEmpty()
	)
		throw Error('Expected one complete records document.');
	const seen = new Set<string>();
	const result: [string, Markdown][] = [];
	for (const [key, node] of root.attrEntries()) {
		if (!validKey(key) || seen.has(nameSlot(key)) || !(node instanceof Y.Node))
			throw Error(
				'Expected distinct, filename-safe record keys and record nodes.',
			);
		seen.add(nameSlot(key));
		result.push([key, snapshot(node)]);
	}
	return result.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
