import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { simpleDiffString } from 'lib0/diff';

import {
	isMarkdown,
	type JsonValue,
	type Markdown,
} from '../../core/src/markdown-api.js';
import { documentLimit } from './limits.js';
import { entries, nameSlot, snapshot, validKey } from './shape.js';
import { errors } from './transport.js';

export function writeText(node: Y.Node, next: string) {
	const { index, remove, insert } = simpleDiffString(
		node.toArray().join(''),
		next,
	);
	if (remove === 0 && insert === '') return false;
	node.applyDelta(node.change.retain(index).delete(remove).insert(insert));
	return true;
}

/** The live plain-text operations supported by a Markdown body. */
type TextNode = {
	readonly length: number;
	insert(index: number, text: string): void;
	delete(index: number, length?: number): void;
};

type Patch = { fields?: Record<string, JsonValue | undefined>; body?: string };
type Store = {
	doc: Y.Doc;
	readonly storageFailed: boolean;
	committed?: (() => Promise<void>) | undefined;
};

function setValue(doc: Y.Doc, key: string, patch: Patch, insert = false) {
	const root = doc.get('records', 'records');
	if (!validKey(key)) throw Error('Invalid record key.');
	const existing = root.getAttr(key);
	if (existing !== undefined && !(existing instanceof Y.Node))
		throw Error('Invalid record node.');
	if (insert && existing) throw Error('This key is already in use.');
	if (!existing) {
		if (!isMarkdown(patch))
			throw Error('Creating a record requires fields and body.');
		for (const other of root.attrKeys())
			if (typeof other !== 'string' || nameSlot(other) === nameSlot(key))
				throw Error('This filename is already in use.');
	} else snapshot(existing);
	const { fields = {}, body } = patch;
	// Validate before starting a Yjs transaction. Throwing during it does not roll back edits.
	if (!fields || typeof fields !== 'object' || Array.isArray(fields))
		throw Error('Invalid fields.');
	const changes = Object.entries(fields);
	const checked = Object.fromEntries(
		changes.map(([key, value]) => [key, value ?? null]),
	);
	if (!isMarkdown({ fields: checked, body: body === undefined ? '' : body }))
		throw Error('Invalid Markdown change.');
	const copy = JSON.parse(JSON.stringify(checked));
	doc.transact(() => {
		const record = existing ?? new Y.Node('record');
		if (!existing) root.setAttr(key, record);
		for (const [field, value] of changes) {
			if (value === undefined) record.deleteAttr(field);
			else record.setAttr(field, copy[field]);
		}
		if (body !== undefined) writeText(record, body);
	});
}

// The raw document stays out of public types. Account handles already have
// a destination and cannot accidentally be followed into a different one.
const locals = new WeakMap<object, Y.Doc>();
export function localDoc(handle: object) {
	const doc = locals.get(handle);
	if (!doc) throw Error('Expected a local document.');
	return doc;
}

export function documentValues(store: Store) {
	const values = editor(store);
	locals.set(values, store.doc);
	return values;
}

function editor(store: Store) {
	const { doc } = store;
	const root = doc.get('records', 'records');
	function node(key: string) {
		const value = root.getAttr(key);
		if (value === undefined) return undefined;
		if (!(value instanceof Y.Node)) throw Error('Invalid record node.');
		return value;
	}
	function writable() {
		if (store.storageFailed)
			throw Error('Local save failed. Copy your text before leaving.');
	}
	async function committed() {
		writable();
		await store.committed?.();
		writable();
	}
	return {
		/** Edit plain text by character. Await committed() to confirm the save. */
		node(key: string): TextNode | undefined {
			return node(key);
		},
		committed,
		get storageFailed() {
			return store.storageFailed;
		},
		subscribe(listener: () => void) {
			doc.on('updateV2', listener);
			return () => doc.off('updateV2', listener);
		},
		get(key: string) {
			const record = node(key);
			return record && snapshot(record);
		},
		entries: () => entries(doc),
		// Creation requires a complete value. A late checkbox edit cannot recreate a deleted task.
		async set(key: string, patch: Patch) {
			writable();
			setValue(doc, key, patch);
			await committed();
		},
		async delete(key: string) {
			writable();
			const found = node(key) !== undefined;
			if (found) root.deleteAttr(key);
			await committed();
			return found;
		},
	};
}

/** Stage a merge against the current replica, including edits made during a request.
 * The caller applies the checked bytes synchronously before notifying observers. */
export function checkedUpdate(
	doc: Y.Doc,
	state: string,
	validate?: (rows: ReturnType<typeof entries>) => void,
) {
	const incoming = fromBase64(state);
	if (!state || toBase64(incoming) !== state)
		throw Error('Expected base64 Yjs data.');
	const candidate = Y.createDocFromUpdateV2(Y.encodeStateAsUpdateV2(doc));
	Y.applyUpdateV2(candidate, incoming);
	const rows = entries(candidate);
	validate?.(rows);
	return incoming;
}

// Studio follows an incremental peer while retaining Cloud copy and size checks.
export function studioValues(store: Store) {
	const values = replicaEditor(store);
	locals.set(values, store.doc);
	return values;
}

function replicaEditor(store: Store) {
	const values = editor(store);
	const { doc } = store;
	return Object.assign(values, {
		/** Encode on demand. Concurrent edits on other devices may need more room. */
		capacity: () => ({
			bytes: Y.encodeStateAsUpdateV2(doc).length,
			limit: documentLimit,
		}),
		// Stage on the actual replica, including deleted nodes. Apply exactly the
		// checked update as one transaction, with no await between snapshot and merge.
		async insert(batch: ReadonlyArray<readonly [string, Markdown]>) {
			if (!batch.length) return;
			if (store.storageFailed)
				throw Error('Local save failed. Copy your text before leaving.');
			const fork = Y.createDocFromUpdateV2(Y.encodeStateAsUpdateV2(doc));
			fork.transact(() => {
				for (const [key, value] of batch) setValue(fork, key, value, true);
			});
			const update = Y.encodeStateAsUpdateV2(fork);
			if (update.length > documentLimit)
				throw Error(
					'Nothing copied. This would exceed 512 KiB including history. Copy fewer entries or shorten large ones.',
				);
			Y.applyUpdateV2(doc, update);
			await values.committed();
		},
	});
}

export function connectedValues(
	store: Store,
	send: (input: { update?: string }, signal?: AbortSignal) => Promise<string>,
) {
	const values = replicaEditor(store);
	const { doc } = store;
	async function exchange(push: boolean, signal?: AbortSignal) {
		await values.committed();
		if (push) entries(doc);
		const bytes = push ? Y.encodeStateAsUpdateV2(doc) : undefined;
		if (bytes && bytes.length > documentLimit) {
			const { error } = errors.DocumentTooLarge();
			throw Object.assign(Error(error.message), error);
		}
		const state = await send(bytes ? { update: toBase64(bytes) } : {}, signal);
		if (store.storageFailed)
			throw Error('Local save failed. Copy your text before leaving.');
		Y.applyUpdateV2(doc, checkedUpdate(doc, state));
		await values.committed();
	}
	return Object.assign(values, {
		sync: (signal?: AbortSignal) => exchange(true, signal),
		refresh: (signal?: AbortSignal) => exchange(false, signal),
	});
}
