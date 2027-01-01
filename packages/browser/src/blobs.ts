import { validKey, validName } from '@epicenter/core/adapter';
import { defineErrors, type InferErrors, messageOf } from 'wellcrafted/error';
import { type Result, tryAsync } from 'wellcrafted/result';

type Operation = 'put' | 'get' | 'delete' | 'keys';

const errors = defineErrors({
	InvalidBlobStoreName: () => ({ message: 'Invalid blob store name.' }),
	InvalidBlobId: () => ({ message: 'Invalid blob ID.' }),
	BlobStorageFailed: ({
		operation,
		cause,
	}: {
		operation: Operation;
		cause: unknown;
	}) => ({
		message: `Blob ${operation} failed: ${messageOf(cause)}`,
		operation,
		reason: cause instanceof Error ? cause.name : 'UnknownError',
	}),
});

function open(name: string) {
	return new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(`epicenter:blobs:${name}`, 1);
		request.onupgradeneeded = () => request.result.createObjectStore('blobs');
		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result);
	});
}

/** Local to this origin, independent of documents and sync. Opens IndexedDB on first use. */
export function blobs(name: string) {
	async function run<T>(
		operation: Operation,
		id: string | undefined,
		queue: (store: IDBObjectStore) => () => T,
	): Promise<Result<T, InferErrors<typeof errors>>> {
		if (!validName(name)) return errors.InvalidBlobStoreName();
		if (operation !== 'keys' && !validKey(id)) return errors.InvalidBlobId();
		return tryAsync({
			try: async () => {
				const db = await open(name);
				try {
					const mode =
						operation === 'get' || operation === 'keys'
							? 'readonly'
							: 'readwrite';
					const tx = db.transaction('blobs', mode);
					const result = queue(tx.objectStore('blobs'));
					// A successful request can still roll back when the transaction commits.
					await new Promise<void>((resolve, reject) => {
						tx.oncomplete = () => resolve();
						tx.onabort = () =>
							reject(
								tx.error ??
									new DOMException('Blob transaction aborted.', 'AbortError'),
							);
					});
					return result();
				} finally {
					db.close();
				}
			},
			catch: (cause) => errors.BlobStorageFailed({ operation, cause }),
		});
	}

	return {
		put(id: string, blob: Blob) {
			return run('put', id, (store) => {
				// Slice even a File into a plain Blob without reading its bytes into JS.
				store.put(Blob.prototype.slice.call(blob, 0, blob.size, blob.type), id);
				return () => undefined;
			});
		},
		get(id: string) {
			return run('get', id, (store) => {
				const request = store.get(id);
				return (): Blob | null => {
					const value: unknown = request.result;
					if (value === undefined) return null;
					if (!(value instanceof Blob) || value instanceof File)
						throw new DOMException('Invalid stored blob.', 'DataError');
					return value;
				};
			});
		},
		delete(id: string) {
			return run('delete', id, (store) => {
				const previous = store.getKey(id);
				store.delete(id);
				return () => previous.result !== undefined;
			});
		},
		keys() {
			return run('keys', undefined, (store) => {
				const request = store.getAllKeys();
				return () => {
					const keys = request.result;
					if (!keys.every(validKey))
						throw new DOMException('Invalid stored blob ID.', 'DataError');
					return keys;
				};
			});
		},
	};
}
