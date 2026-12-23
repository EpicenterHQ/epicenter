import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { simpleDiffString } from 'lib0/diff';
import { Err, Ok } from 'wellcrafted/result';

import { isMarkdown, type Markdown } from '../../core/src/markdown-api.js';
import { documentErrors } from './errors.js';
import { documentLimit } from './limits.js';
import type { LocalDocument } from './local.js';
import { entries, nameSlot, snapshot, validKey } from './shape.js';

export function writeText(node: Y.Node, next: string) {
	const { index, remove, insert } = simpleDiffString(
		node.toArray().join(''),
		next,
	);
	if (remove === 0 && insert === '') return false;
	node.applyDelta(node.change.retain(index).delete(remove).insert(insert));
	return true;
}

type Patch = { fields?: Partial<Markdown['fields']>; body?: Markdown['body'] };
export type Store = {
	doc: Y.Doc;
	readonly storageFailed: boolean;
	committed?: (() => Promise<void>) | undefined;
};

function setValue(doc: Y.Doc, key: string, patch: Patch, insert = false) {
	const root = doc.get('records', 'records');
	if (!validKey(key)) return documentErrors.InvalidRecordKey();
	const existing = root.getAttr(key);
	if (existing !== undefined && !(existing instanceof Y.Node))
		throw Error('Invalid record node.');
	if (insert && existing) return documentErrors.RecordExists(key);
	if (!existing) {
		if (!isMarkdown(patch)) return documentErrors.IncompleteRecord(key);
		for (const other of root.attrKeys())
			if (typeof other !== 'string' || nameSlot(other) === nameSlot(key))
				return documentErrors.FilenameConflict(key);
	} else snapshot(existing);
	const { fields = {}, body } = patch;
	// Validate before starting a Yjs transaction. Throwing during it does not roll back edits.
	if (!fields || typeof fields !== 'object' || Array.isArray(fields))
		return documentErrors.InvalidFields(key);
	const changes = Object.entries(fields);
	const checked = Object.fromEntries(
		changes.map(([key, value]) => [key, value ?? null]),
	);
	if (!isMarkdown({ fields: checked, body: body === undefined ? '' : body }))
		return documentErrors.InvalidMarkdown(key);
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
	return Ok(undefined);
}

// Editor identity is independent of credentials. Keep raw documents private.
const locals = new WeakMap<object, { store: Store; lifetime: AbortSignal }>();
export function localStore(handle: object) {
	const store = locals.get(handle);
	if (!store) throw Error('Expected a local document.');
	return store;
}
export function localDoc(handle: object) {
	return localStore(handle).store.doc;
}

export function documentValues(name: string, store: Store) {
	const controller = new AbortController();
	store.doc.on('destroy', () => controller.abort());
	const values = editor(name, store);
	locals.set(values, { store, lifetime: controller.signal });
	return values;
}

function editor(name: string, store: Store) {
	const { doc } = store;
	const root = doc.get('records', 'records');
	function active() {
		if (doc.isDestroyed) throw Error('Document closed.');
	}
	function node(key: string) {
		active();
		const value = root.getAttr(key);
		if (value === undefined) return undefined;
		if (!(value instanceof Y.Node)) throw Error('Invalid record node.');
		return value;
	}
	// Keep @y/y rc.31's incomplete declarations out of strict consumers.
	// Return the original node so bindings can narrow it with instanceof Y.Node.
	const body: (key: string) =>
		| {
				readonly length: number;
				insert(index: number, text: string): void;
				delete(index: number, length?: number): void;
		  }
		| undefined = node;
	async function committed() {
		if (store.storageFailed) return documentErrors.StorageFailed();
		try {
			await store.committed?.();
		} catch {
			return documentErrors.StorageFailed();
		}
		return store.storageFailed ? documentErrors.StorageFailed() : Ok(undefined);
	}
	return {
		get name() {
			return name;
		},
		/** Measure encoded state including retained history, in bytes. */
		encodedSize() {
			active();
			return Y.encodeStateAsUpdateV2(doc).length;
		},
		/** Edit plain text by character. Await committed() to confirm the save. */
		node: body,
		committed,
		get storageFailed() {
			return store.storageFailed;
		},
		subscribe(listener: () => void) {
			active();
			const notify = () => listener();
			doc.on('updateV2', notify);
			return () => doc.off('updateV2', notify);
		},
		get(key: string) {
			const record = node(key);
			return record && snapshot(record);
		},
		entries() {
			active();
			return entries(doc);
		},
		// Creation requires a complete value. A late checkbox edit cannot recreate a deleted task.
		async set(key: string, patch: Patch) {
			if (store.storageFailed) return documentErrors.StorageFailed();
			try {
				const result = setValue(doc, key, patch);
				if (result.error) return result;
			} catch (cause) {
				if (store.storageFailed) return documentErrors.StorageFailed();
				throw cause;
			}
			return committed();
		},
		async delete(key: string) {
			if (store.storageFailed) return documentErrors.StorageFailed();
			if (!validKey(key)) return documentErrors.InvalidRecordKey();
			const found = node(key) !== undefined;
			try {
				if (found) root.deleteAttr(key);
			} catch (cause) {
				if (store.storageFailed) return documentErrors.StorageFailed();
				throw cause;
			}
			const saved = await committed();
			return saved.error ? saved : Ok(found);
		},
	};
}

/** Stage a merge against the current replica, including edits made during a request.
 * The caller applies the checked bytes synchronously before notifying observers. */
export function checkedUpdate(
	doc: Y.Doc,
	state: string,
	validate?: (rows: ReturnType<typeof entries>) => void,
	expected?: Map<number, number>,
) {
	const incoming = fromBase64(state);
	if (!state || toBase64(incoming) !== state)
		throw Error('Expected base64 Yjs data.');
	const candidate = Y.createDocFromUpdateV2(Y.encodeStateAsUpdateV2(doc));
	Y.applyUpdateV2(candidate, incoming);
	const rows = entries(candidate);
	validate?.(rows);
	if (
		expected &&
		!covers(Y.decodeStateVector(Y.encodeStateVector(candidate)), expected)
	)
		throw Error('Incomplete peer update.');
	return incoming;
}

// Stage the entire batch, including deleted history. No await between snapshot and merge.
export async function insertBatch(
	values: LocalDocument,
	batch: ReadonlyArray<readonly [string, Markdown]>,
) {
	const doc = localDoc(values);
	if (!batch.length) return Ok(undefined);
	if (values.storageFailed) return documentErrors.StorageFailed();
	const fork = Y.createDocFromUpdateV2(Y.encodeStateAsUpdateV2(doc));
	const staged = fork.transact(() => {
		for (const [key, value] of batch) {
			const { error } = setValue(fork, key, value, true);
			if (error) return Err(error);
		}
		return Ok(undefined);
	});
	if (staged.error) return staged;
	const update = Y.encodeStateAsUpdateV2(fork);
	if (update.length > documentLimit) return documentErrors.BatchTooLarge();
	try {
		Y.applyUpdateV2(doc, update);
	} catch (cause) {
		if (values.storageFailed) return documentErrors.StorageFailed();
		throw cause;
	}
	return values.committed();
}

export function covers(
	actual: Map<number, number>,
	expected: Map<number, number>,
) {
	for (const [id, clock] of expected)
		if ((actual.get(id) ?? 0) < clock) return false;
	return true;
}
