import * as Y from '@y/y';
import { simpleDiffString } from 'lib0/diff';
import { Err, Ok, type Result } from 'wellcrafted/result';

import { isMarkdown, type Markdown } from '../../core/src/markdown-api.js';
import { type DeleteError, documentErrors, type SetError } from './errors.js';
import { documentLimit } from './limits.js';
import {
	checkedBytes,
	localDoc,
	localStore,
	observe,
	replica,
	type Store,
} from './replica.js';
export { localDoc, type Store } from './replica.js';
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

export function documentHandle(
	name: string,
	store: Store,
	release?: () => void | Promise<void>,
) {
	const handle = replica(
		{ kind: 'markdown', validate: entries },
		name,
		store,
		release,
	);
	const signal = localStore(handle).lifetime;
	return Object.assign(handle, markdown(store, signal), {
		subscribe(listener: () => void) {
			return observe(handle, () => listener());
		},
	});
}
function markdown(store: Store, signal: AbortSignal) {
	function failure() {
		if (signal.aborted || doc.isDestroyed)
			return documentErrors.DocumentClosed();
		if (store.storageFailed) return documentErrors.StorageFailed();
	}
	const { doc } = store;
	const root = doc.get('records', 'records');
	function active() {
		if (signal.aborted || doc.isDestroyed) throw Error('Document closed.');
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
	return {
		node: body,
		get(key: string) {
			const record = node(key);
			return record && snapshot(record);
		},
		entries() {
			active();
			return entries(doc);
		},
		// Creation requires a complete value. A late checkbox edit cannot recreate a deleted task.
		set(key: string, patch: Patch): Result<void, SetError> {
			const unavailable = failure();
			if (unavailable) return unavailable;
			try {
				return setValue(doc, key, patch);
			} catch (cause) {
				const unavailable = failure();
				if (unavailable) return unavailable;
				throw cause;
			}
		},
		delete(key: string): Result<boolean, DeleteError> {
			const unavailable = failure();
			if (unavailable) return unavailable;
			if (!validKey(key)) return documentErrors.InvalidRecordKey();
			const found = node(key) !== undefined;
			try {
				if (found) root.deleteAttr(key);
			} catch (cause) {
				const unavailable = failure();
				if (unavailable) return unavailable;
				throw cause;
			}
			return Ok(found);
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
	return checkedBytes(
		doc,
		state,
		(candidate) => {
			const rows = entries(candidate);
			validate?.(rows);
		},
		expected,
	);
}
// Stage the entire batch, including deleted history. No await between snapshot and merge.
export async function insertBatch(
	values: Pick<
		ReturnType<typeof documentHandle>,
		'storageFailed' | 'whenSaved'
	>,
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
	return values.whenSaved();
}
