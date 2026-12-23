import * as Y from '@y/y';
import { messageOf } from 'wellcrafted/error';
import { Ok, type UnwrapOk } from 'wellcrafted/result';

import { documentValues } from './document.js';
import { documentErrors } from './errors.js';
import { browserStore, removeStore } from './storage.js';

const prefix = 'epicenter:document:';
export const validName = (name: unknown): name is string =>
	typeof name === 'string' && /^[a-z][a-z0-9-]{0,62}$/.test(name);
export function checkName(name: string) {
	if (!validName(name)) throw Error('Invalid document name.');
}

// Only headless runtimes use memory. A blocked IndexedDB is a save failure.
const browser =
	typeof window !== 'undefined' || 'WorkerGlobalScope' in globalThis;
function memoryStore() {
	const doc = new Y.Doc();
	return {
		doc,
		get storageFailed() {
			return doc.isDestroyed;
		},
		close: () => doc.destroy(),
	};
}
async function create(name: string) {
	const store = browser ? await browserStore(prefix + name) : memoryStore();
	store.doc.on('destroy', () => opened.delete(name));
	return { editor: documentValues(name, store), close: store.close };
}
const opened = new Map<string, ReturnType<typeof create>>();

/** Open the same device copy offline, regardless of sign-in state. */
async function document(name: string) {
	if (!validName(name)) return documentErrors.InvalidDocumentName();
	let pending = opened.get(name);
	if (!pending) {
		pending = create(name);
		opened.set(name, pending);
		void pending.catch(() => {
			if (opened.get(name) === pending) opened.delete(name);
		});
	}
	try {
		return Ok((await pending).editor);
	} catch (cause) {
		return documentErrors.OpenFailed(messageOf(cause));
	}
}

/** Inventory only. Even an unused, empty database can be present. */
async function documents() {
	if (!browser) return Ok([...opened.keys()].sort());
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
	const pending = opened.get(name);
	try {
		if (pending) (await pending).close();
		return browser ? await removeStore(prefix + name) : Ok(undefined);
	} catch (cause) {
		return documentErrors.RemovalFailed(messageOf(cause));
	}
}

export const local = { document, documents, removeDocument };
export type LocalDocument = UnwrapOk<Awaited<ReturnType<typeof document>>>;
