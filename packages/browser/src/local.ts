import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok, type UnwrapOk } from 'wellcrafted/result';

import { documentErrors, type StorageError } from './errors.js';
import { documentPool, validName, yjsPool } from './pool.js';
import { complete } from './replica.js';
import { entries } from './shape.js';
import { browserStore, removeStore } from './storage.js';

const prefix = 'epicenter:document:';
const rawPrefix = 'epicenter:yjs:';
export function checkName(name: string) {
	if (!validName(name)) throw Error('Invalid document name.');
}

// Only headless runtimes use memory. A blocked IndexedDB is a save failure.
const browser =
	typeof window !== 'undefined' || 'WorkerGlobalScope' in globalThis;
const memory = new Map<string, Uint8Array>();
// The lock follows the store, not a particular handle. This also covers
// temporary acquisitions during sync. No database is opened on contention.
const busy = Symbol('busy');
async function acquire(name: string) {
	if (!navigator.locks)
		throw Error('Document ownership requires Web Locks in a secure context.');
	const ready = Promise.withResolvers<void>();
	const held = Promise.withResolvers<void>();
	const released = navigator.locks.request(
		name,
		{ ifAvailable: true },
		(lock) => {
			if (!lock) {
				ready.reject(busy);
				return;
			}
			ready.resolve();
			return held.promise;
		},
	);
	void released.catch(ready.reject);
	await ready.promise;
	return async () => {
		held.resolve();
		await released;
	};
}
async function openBrowser(
	name: string,
	lock: string,
	validate: (doc: Y.Doc) => void,
) {
	const release = await acquire(lock);
	try {
		const store = await browserStore(name, validate);
		store.doc.on('destroy', () => {
			void release();
		});
		const close = store.close;
		return Object.assign(store, {
			async close() {
				try {
					close();
				} finally {
					await release();
				}
			},
		});
	} catch (error) {
		await release();
		throw error;
	}
}
// Existing Studio hosts choose the original storage and lock keys. They
// get the same leases, save barriers and recovery as public references.
export function browserDocuments(
	database: (name: string) => string,
	lock = database,
) {
	return documentPool(
		(name) => openBrowser(database(name), lock(name), entries),
		(cause) => cause === busy,
	);
}
function loader(namespace: string, validate: (doc: Y.Doc) => void) {
	return async (key: string) => {
		const name = namespace + key;
		if (browser) return openBrowser(name, name, validate);
		const prior = memory.get(name);
		const doc = prior ? Y.createDocFromUpdateV2(prior) : new Y.Doc();
		memory.set(name, Y.encodeStateAsUpdateV2(doc));
		return {
			doc,
			get storageFailed() {
				return doc.isDestroyed;
			},
			close() {
				memory.set(name, Y.encodeStateAsUpdateV2(doc));
				doc.destroy();
			},
		};
	};
}
const pool = documentPool(loader(prefix, entries), (cause) => cause === busy);
const raw = yjsPool(loader(rawPrefix, complete), (cause) => cause === busy);
/** Inventory only. Even an unused, empty database can be present. */
async function documents(format: 'markdown' | 'yjs' = 'yjs') {
	const namespace = format === 'yjs' ? rawPrefix : prefix;
	if (!browser)
		return Ok(
			[...memory.keys()]
				.filter((key) => key.startsWith(namespace))
				.map((key) => key.slice(namespace.length))
				.sort(),
		);
	try {
		if (!globalThis.indexedDB?.databases)
			return documentErrors.DiscoveryUnavailable();
		const databases = await indexedDB.databases();
		return Ok(
			databases
				.flatMap(({ name }) => {
					if (!name?.startsWith(namespace)) return [];
					const key = name.slice(namespace.length);
					return validName(key) ? [key] : [];
				})
				.sort(),
		);
	} catch {
		return documentErrors.DiscoveryUnavailable();
	}
}

/** Erase one device copy including unsent edits. No data is sent to a peer. */
async function removeDocument(
	name: string,
	format: 'markdown' | 'yjs' = 'yjs',
) {
	const key = (format === 'yjs' ? rawPrefix : prefix) + name;
	if (!validName(name)) return documentErrors.InvalidDocumentName();

	try {
		await (format === 'yjs' ? raw : pool).remove(name);
		memory.delete(key);
		if (!browser) return Ok(undefined);
		const release = await acquire(key);
		try {
			return await removeStore(key);
		} finally {
			await release();
		}
	} catch (cause) {
		if (cause === busy) return documentErrors.DocumentBusy(name);
		return documentErrors.RemovalFailed(messageOf(cause));
	}
}

export const local = {
	document: raw.document,
	markdown: pool.document,
	documents,
	removeDocument,
};
export type MarkdownReference = ReturnType<typeof local.markdown>;
export type MarkdownHandle = UnwrapOk<
	Awaited<ReturnType<MarkdownReference['open']>>
>;

export type SaveState =
	| { status: 'saved' }
	| { status: 'saving' }
	| {
			status: 'failed';
			error: StorageError;
	  };

export type DocumentReference = ReturnType<typeof local.document>;
export type DocumentHandle = UnwrapOk<
	Awaited<ReturnType<DocumentReference['open']>>
>;

// rc.31's declarations have unresolved names. Keep the default SDK usable
// with strict TypeScript. Native bindings can narrow with instanceof Y.Doc.
export interface NativeDocument {
	readonly isDestroyed: boolean;
	get(
		key: string,
		name?: string,
	): {
		readonly length: number;
		getAttr(key: string): unknown;
		setAttr(key: string, value: unknown): unknown;
		deleteAttr(key: string): void;
		insert(index: number, text: string, format?: Record<string, unknown>): void;
		delete(index: number, length?: number): void;
	};
	transact(run: () => void): void;
}
