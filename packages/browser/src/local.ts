import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok, type UnwrapOk } from 'wellcrafted/result';

import { documentErrors } from './errors.js';
import { documentPool, validName } from './pool.js';
import { browserStore, removeStore } from './storage.js';

const prefix = 'epicenter:document:';
export function checkName(name: string) {
	if (!validName(name)) throw Error('Invalid document name.');
}

// Only headless runtimes use memory. A blocked IndexedDB is a save failure.
const browser =
	typeof window !== 'undefined' || 'WorkerGlobalScope' in globalThis;
const memory = new Map<string, Uint8Array>();
const pool = documentPool(async (name) => {
	if (browser) return browserStore(prefix + name);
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
});
/** Inventory only. Even an unused, empty database can be present. */
async function documents() {
	if (!browser) return Ok([...memory.keys()].sort());
	try {
		if (!globalThis.indexedDB?.databases)
			return documentErrors.DiscoveryUnavailable();
		const databases = await indexedDB.databases();
		return Ok(
			databases
				.flatMap(({ name }) => {
					if (!name?.startsWith(prefix)) return [];
					const key = name.slice(prefix.length);
					return validName(key) ? [key] : [];
				})
				.sort(),
		);
	} catch {
		return documentErrors.DiscoveryUnavailable();
	}
}

/** Erase one device copy including unsent edits. No data is sent to a peer. */
async function removeDocument(name: string) {
	if (!validName(name)) return documentErrors.InvalidDocumentName();

	try {
		await pool.remove(name);
		memory.delete(name);
		return browser ? await removeStore(prefix + name) : Ok(undefined);
	} catch (cause) {
		return documentErrors.RemovalFailed(messageOf(cause));
	}
}

export const local = { document: pool.document, documents, removeDocument };
export type DocumentReference = ReturnType<typeof local.document>;
export type DocumentHandle = UnwrapOk<
	Awaited<ReturnType<DocumentReference['open']>>
>;

export type SaveState =
	| { status: 'saved' }
	| { status: 'saving' }
	| {
			status: 'failed';
			error: ReturnType<typeof documentErrors.StorageFailed>['error'];
	  };
