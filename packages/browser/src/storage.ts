/**
 * The document in this browser: one IndexedDB store of Yjs updates. Loading
 * merges them into one, and every change after is added as it happens.
 */

import * as Y from '@y/y';

import type { Approval } from './document.js';
import { DocumentError, documentErrors } from './errors.js';

/** Use the exact database name chosen by the host. Never fall back to RAM. */
export async function browserStore(name: string, onFailure?: () => void) {
	const doc = new Y.Doc();
	const open = indexedDB.open(name, 1);
	open.onupgradeneeded = () => {
		open.result.createObjectStore('updates', { autoIncrement: true });
		open.result.createObjectStore('device');
	};
	const db = await read(open);
	let closed = false;
	function close() {
		if (closed) return;
		closed = true;
		db.close();
		doc.destroy();
	}
	db.onversionchange = close;
	db.onclose = close;
	try {
		await commit(db.transaction('updates', 'readwrite'), async (tx) => {
			const updates = tx.objectStore('updates');
			const rows = await read(updates.getAll());
			// Zero rows means this device has never had history, including deletions.
			if (!rows.length) return;
			for (const update of rows) Y.applyUpdateV2(doc, update);
			const compacted = Y.encodeStateAsUpdateV2(doc);
			updates.clear();
			updates.add(compacted);
		});

		if (closed) throw Error('Document closed while opening.');
	} catch (error) {
		close();
		throw error;
	}
	let pending = Promise.resolve();
	let failed: DocumentError | undefined;
	async function store(update: Uint8Array) {
		try {
			await commit(db.transaction('updates', 'readwrite'), (tx) => {
				tx.objectStore('updates').add(update);
			});
		} catch (cause) {
			failed ??= new DocumentError(documentErrors.StorageFailed().error, {
				cause,
			});
			onFailure?.();
		}
	}
	doc.on('updateV2', (update: Uint8Array) => {
		pending = store(update);
	});
	void navigator.storage?.persist?.().catch(() => {});
	// Readwrite transactions on the same store commit in creation order.
	return {
		doc,
		close,
		approval: {
			read: () =>
				commit(db.transaction('device'), (tx) =>
					read<Approval | undefined>(tx.objectStore('device').get('approved')),
				),
			write(value: Approval, onlyIfEmpty: boolean) {
				// A different tab may have saved the first edit since this editor opened.
				return commit(
					db.transaction(['updates', 'device'], 'readwrite'),
					async (tx) => {
						if (onlyIfEmpty && (await read(tx.objectStore('updates').count())))
							return false;
						tx.objectStore('device').put(value, 'approved');
						return true;
					},
				);
			},
			run(action: () => Promise<void>, signal: AbortSignal) {
				return navigator.locks.request(name, { signal }, action);
			},
		},
		get storageFailed() {
			return !!failed || closed;
		},
		async committed() {
			await pending;
			if (failed) throw failed;
			if (closed) throw new DocumentError(documentErrors.StorageFailed().error);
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
	return new Promise<void>((resolve, reject) => {
		const deletion = indexedDB.deleteDatabase(name);
		deletion.onblocked = () =>
			reject(new DocumentError(documentErrors.RemovalPending().error));
		deletion.onerror = () => reject(deletion.error);
		deletion.onsuccess = () => resolve();
	});
}
