/**
 * The document in this browser: one IndexedDB store of Yjs updates. Loading
 * merges them into one, and every change after is added as it happens.
 */

import * as Y from '@y/y';

/** Use the exact database name chosen by the host. Never fall back to RAM. */
export async function browserStore(name: string, onFailure?: () => void) {
	const doc = new Y.Doc();
	const open = indexedDB.open(name, 1);
	open.onupgradeneeded = () =>
		open.result.createObjectStore('updates', { autoIncrement: true });
	const db = await read(open);

	await commit(db.transaction('updates', 'readwrite'), async (tx) => {
		const updates = tx.objectStore('updates');
		for (const update of await read(updates.getAll()))
			Y.applyUpdateV2(doc, update);
		const compacted = Y.encodeStateAsUpdateV2(doc);
		updates.clear();
		updates.add(compacted);
	});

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
		get storageFailed() {
			return failed;
		},
		async committed() {
			await pending;
			if (failed) throw Error('A local document change could not be saved.');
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
): Promise<T> {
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
