import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import { isMarkdown, stringify } from '../../core/src/markdown-api.js';
import { documentErrors } from './errors.js';
import type { DocumentHandle } from './local.js';
import { localStore } from './replica.js';
import { plainText } from './text.js';

// Reserve index.md. Escape rather than sanitize so different names stay
// distinct even on case-insensitive filesystems.
function segment(key: string, file = false) {
	if (key.length > 252) throw Error('Path segment too long.');
	if (
		/^[a-z0-9_-]+$/.test(key) &&
		(!file || key !== 'index') &&
		!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(key)
	)
		return key;
	if (/\p{Cs}/u.test(key)) throw Error('Invalid Unicode path.');
	const bytes = new TextEncoder().encode(key);
	if (bytes.length > 125) throw Error('Encoded path segment too long.');
	return (
		'~' +
		Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
	);
}

function render(node: Y.Node, root: boolean) {
	const fields = Object.fromEntries(
		Array.from(node.attrEntries()).flatMap(([key, value]) => {
			if (typeof key !== 'string')
				throw Error('Expected string attribute keys.');
			if (value instanceof Y.Node && root) return [];
			return [
				[key, value instanceof Y.Node ? value.toDeltaDeep().toJSON() : value],
			];
		}),
	);
	let body: string;
	try {
		body = plainText(node);
	} catch {
		// Keep formatting, embeds and their order in the readable export.
		body = fenced(node.toDeltaDeep().toJSON().children);
	}
	const value = { fields, body };
	if (isMarkdown(value)) return stringify(value);
	return fenced(value);
}
function fenced(value: unknown) {
	const json = JSON.stringify(
		value,
		(_, item) => {
			if (
				typeof item === 'undefined' ||
				(typeof item === 'number' && !Number.isFinite(item))
			)
				throw Error('Unsupported JSON value.');
			return item;
		},
		2,
	);
	return '```json\n' + json + '\n```\n';
}

/** Render a view of current content without touching disk or changing the document. */
export function materialize(
	handle: DocumentHandle,
): Result<
	Map<string, string>,
	ReturnType<
		typeof documentErrors.DocumentClosed | typeof documentErrors.ExportFailed
	>['error']
> {
	const { store, lifetime, format } = localStore(handle);
	if (lifetime.aborted) return documentErrors.DocumentClosed();
	if (format.kind !== 'yjs')
		return documentErrors.ExportFailed('Expected a generic Yjs document.');
	try {
		const files = new Map<string, string>();
		for (const [name, root] of store.doc.share) {
			const folder = segment(handle.name) + '/' + segment(name) + '/';
			files.set(folder + 'index.md', render(root, true));
			for (const [key, value] of root.attrEntries()) {
				if (value instanceof Y.Node)
					files.set(
						folder + segment(String(key), true) + '.md',
						render(value, false),
					);
			}
		}
		return Ok(files);
	} catch (error) {
		return documentErrors.ExportFailed(messageOf(error));
	}
}
