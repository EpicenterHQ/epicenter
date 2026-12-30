/**
 * One IndexedDB store of Yjs updates. Each owner replaces the snapshot
 * under a Web Lock and checks for writes outside the SDK.
 */

import {
	claimDestination,
	complete,
	documentErrors,
	type Store,
} from '@epicenter/core/adapter';
import type { SaveState } from '@epicenter/core/document';
import * as Y from '@y/y';
import { Ok } from 'wellcrafted/result';

/** Use the exact database name chosen by the host. Never fall back to RAM. */
export async function browserStore(name: string) {
	const doc = new Y.Doc();
	const open = indexedDB.open(name, 1);
	open.onupgradeneeded = () => {
		open.result.createObjectStore('updates', { autoIncrement: true });
		open.result.createObjectStore('metadata').put(null, 'destination');
	};
	const db = await read(open);
	let lastKey: IDBValidKey | undefined;
	let closed = false;
	let state: SaveState = { status: 'saved' };
	const listeners = new Set<(state: SaveState) => void>();
	function change(next: SaveState) {
		if (state.status === next.status) return;
		state = next;
		for (const listener of listeners) {
			try {
				listener(next);
			} catch (error) {
				globalThis.reportError(error);
			}
		}
	}
	function close() {
		if (closed) return;
		closed = true;
		change({ status: 'failed', error: documentErrors.DocumentClosed().error });
		db.close();
		doc.destroy();
	}
	db.onversionchange = close;
	db.onclose = close;
	try {
		// Reopening a saved document is a read. The next edit replaces the
		// whole log anyway. Remember its last key to detect a competing writer.
		await commit(db.transaction('updates', 'readonly'), async (tx) => {
			const updates = tx.objectStore('updates');
			const [rows, last] = await Promise.all([
				read(updates.getAll()),
				read(updates.openKeyCursor(null, 'prev')),
			]);
			for (const update of rows) Y.applyUpdateV2(doc, update);
			if (rows.length) complete(doc);
			lastKey = last?.key;
		});

		if (closed) throw Error('Document closed while opening.');
	} catch (error) {
		close();
		throw error;
	}
	// Transactions on the same object store commit in order. Only the
	// newest promise can clear saving. Any failed append stays failed.
	let pending = Promise.resolve();
	// Refuse to overwrite a competing writer.
	async function write(bytes: Uint8Array) {
		lastKey = await commit(
			db.transaction('updates', 'readwrite'),
			async (tx) => {
				const updates = tx.objectStore('updates');
				const latest = await read(updates.openKeyCursor(null, 'prev'));
				if (latest?.key !== lastKey)
					throw Error('Another writer changed this document.');
				updates.clear();
				return read(updates.add(bytes));
			},
		);
	}
	let queued = false;
	function schedule() {
		if (closed || queued) return;
		// At most one outstanding transaction and one queued snapshot.
		queued = true;
		const writing = pending
			.then(async () => {
				queued = false;
				if (closed || state.status === 'failed') return;
				await write(Y.encodeStateAsUpdateV2(doc));
			})
			.then(
				() => {
					if (!closed && pending === writing && state.status === 'saving')
						change({ status: 'saved' });
				},
				() => {
					change({
						status: 'failed',
						error: documentErrors.StorageFailed().error,
					});
				},
			);
		pending = writing;
		change({ status: 'saving' });
	}
	doc.on('updateV2', () => {
		if (state.status !== 'failed') schedule();
	});
	void navigator.storage?.persist?.().catch(() => {});

	// The binding is local, not a Yjs field. Commit before releasing any
	// state vector. A lost network reply must not reopen the choice.
	const destination: NonNullable<Store['destination']> = async (
		target,
		action,
	) => {
		if (closed || state.status === 'failed') throw Error('Storage unavailable');
		return commit(
			db.transaction(
				'metadata',
				action === 'check' ? 'readonly' : 'readwrite',
				{ durability: 'strict' },
			),
			async (tx) => {
				const meta = tx.objectStore('metadata');
				const prior = await read(meta.get('destination'));
				return claimDestination(prior, target, action, (value) =>
					meta.put(value, 'destination'),
				);
			},
		);
	};

	return {
		destination,
		doc,
		close,
		get storageFailed() {
			return state.status === 'failed' || closed;
		},
		get saveState() {
			return state;
		},
		onSaveStateChange(listener: (state: SaveState) => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		retrySave() {
			if (!closed && state.status === 'failed') {
				// A queued capture after a failed transaction is still waiting
				// on that transaction. Reuse it for the explicit retry.
				if (queued) change({ status: 'saving' });
				else schedule();
			}
		},
		async committed() {
			await pending;
			if (state.status === 'failed' || closed)
				throw Error('Local save failed.');
		},
	};
}

/** One request can succeed before the transaction that contains it aborts. */
function read<T>(request: IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/**
 * Return the result only after commit. Roll back earlier writes if a later
 * operation throws, including synchronous structured-clone errors.
 * Inside the callback await only requests on this transaction.
 */
async function commit<T>(
	transaction: IDBTransaction,
	apply: (tx: IDBTransaction) => T | Promise<T>,
) {
	const done = new Promise<void>((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onabort = () =>
			reject(transaction.error ?? new Error('Could not save on this device.'));
	});
	try {
		const result = await apply(transaction);
		await done;
		return result;
	} catch (error) {
		try {
			transaction.abort();
		} catch {
			/* Already finished. */
		}
		await done.catch(() => {});
		throw error;
	}
}

export function removeStore(name: string) {
	return new Promise<
		| ReturnType<
				| typeof documentErrors.RemovalFailed
				| typeof documentErrors.RemovalPending
		  >
		| Ok<void>
	>((resolve) => {
		const deletion = indexedDB.deleteDatabase(name);
		deletion.onblocked = () => resolve(documentErrors.RemovalPending());
		deletion.onerror = () =>
			resolve(
				documentErrors.RemovalFailed(
					deletion.error?.message ?? 'Could not remove document.',
				),
			);
		deletion.onsuccess = () => resolve(Ok(undefined));
	});
}
