/**
 * The document in this browser: one IndexedDB store of Yjs updates. Loading
 * merges them into one, and every change after is added as it happens.
 */

import * as Y from '@y/y';
import { Ok } from 'wellcrafted/result';

import { documentErrors } from './errors.js';

/** Use the exact database name chosen by the host. Never fall back to RAM. */
export async function browserStore(name: string, onFailure?: () => void) {
	const doc = new Y.Doc();
	const open = indexedDB.open(name, 1);
	open.onupgradeneeded = () => {
		open.result.createObjectStore('updates', { autoIncrement: true });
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
	let failed = false;
	async function store(update: Uint8Array) {
		try {
			await commit(db.transaction('updates', 'readwrite'), (tx) => {
				tx.objectStore('updates').add(update);
			});
		} catch {
			failed = true;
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
		get storageFailed() {
			return failed || closed;
		},
		async committed() {
			await pending;
			if (failed || closed) throw Error('Local save failed.');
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
