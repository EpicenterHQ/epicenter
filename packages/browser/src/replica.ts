import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Ok, type Result, unwrap } from 'wellcrafted/result';

import {
	documentErrors,
	type ExchangeError,
	type StorageError,
} from './errors.js';
import type { SaveState } from './local.js';

export type Store = {
	doc: Y.Doc;
	readonly storageFailed: boolean;
	readonly saveState?: SaveState;
	onSaveStateChange?(listener: (state: SaveState) => void): () => void;
	committed?(): Promise<void>;
	retrySave?(): void;
	close?(): void | Promise<void>;
};

// Editor identity is independent of credentials. Keep raw documents private.
const locals = new WeakMap<
	object,
	{ store: Store; lifetime: AbortSignal; format: Format }
>();
export function localStore(handle: object) {
	const store = locals.get(handle);
	if (!store) throw Error('Expected a local document.');
	return store;
}
export function localDoc(handle: object) {
	return localStore(handle).store.doc;
}

type Format = { kind: 'markdown' | 'yjs'; validate: (doc: Y.Doc) => void };
export function replica(
	format: Format,
	name: string,
	store: Store,
	release: () => void | Promise<void> = () =>
		store.close ? store.close() : store.doc.destroy(),
) {
	const controller = new AbortController();
	const { signal } = controller;
	const values = lifecycle(name, store, signal);
	let closing: ReturnType<typeof values.whenSaved> | undefined;
	function close(): ReturnType<typeof values.whenSaved> {
		if (closing) return closing;
		// Capture the last write before revoking this lease. Keep the backing
		// store alive until that write settles, even if it failed.
		closing = values.whenSaved().then(async (result) => {
			try {
				await release();
			} catch {
				return documentErrors.StorageFailed();
			}
			return result;
		});
		store.doc.off('destroy', onDestroy);
		controller.abort();
		return closing;
	}
	function onDestroy() {
		void close();
	}
	store.doc.on('destroy', onDestroy);
	const handle = Object.assign(values, {
		close,
		async [Symbol.asyncDispose]() {
			unwrap(await close());
		},
	});
	locals.set(handle, { store, lifetime: signal, format });
	return handle;
}

function lifecycle(name: string, store: Store, signal: AbortSignal) {
	function failure() {
		if (signal.aborted || doc.isDestroyed)
			return documentErrors.DocumentClosed();
		if (store.storageFailed) return documentErrors.StorageFailed();
	}
	function listen(off: () => void) {
		signal.addEventListener('abort', off, { once: true });
		return () => {
			signal.removeEventListener('abort', off);
			off();
		};
	}
	const { doc } = store;
	function active() {
		if (signal.aborted || doc.isDestroyed) throw Error('Document closed.');
	}
	async function whenSaved(): Promise<Result<void, StorageError>> {
		const unavailable = failure();
		if (unavailable) return unavailable;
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
		whenSaved,
		/** Retry only at the owner's request. Never contact a peer. */
		async retrySave(): Promise<Result<void, StorageError>> {
			if (signal.aborted || doc.isDestroyed)
				return documentErrors.DocumentClosed();
			try {
				if (store.storageFailed) store.retrySave?.();
			} catch {
				return documentErrors.StorageFailed();
			}
			return whenSaved();
		},
		get saveState(): SaveState {
			const unavailable = failure();
			if (unavailable) return { status: 'failed', error: unavailable.error };
			return store.saveState ?? { status: 'saved' };
		},
		onSaveStateChange(listener: (state: SaveState) => void) {
			active();
			return listen(
				store.onSaveStateChange?.((state) => listener(state)) ?? (() => {}),
			);
		},
		get storageFailed() {
			return signal.aborted || store.storageFailed;
		},
	};
}
export function observe(handle: object, listener: (bytes: Uint8Array) => void) {
	const {
		store: { doc },
		lifetime,
	} = localStore(handle);
	if (lifetime.aborted || doc.isDestroyed) throw Error('Document closed.');
	const stop = () => {
		doc.off('updateV2', listener);
		lifetime.removeEventListener('abort', stop);
	};
	doc.on('updateV2', listener);
	lifetime.addEventListener('abort', stop, { once: true });
	return stop;
}

export function covers(
	actual: Map<number, number>,
	expected: Map<number, number>,
) {
	for (const [id, clock] of expected)
		if ((actual.get(id) ?? 0) < clock) return false;
	return true;
}

export function complete(doc: Y.Doc) {
	const { pendingStructs, pendingDs, skips } = doc.store;
	if (pendingStructs || pendingDs || !skips.isEmpty())
		throw Error('Incomplete Yjs history.');
}

// Validate a fork so a malformed delta cannot poison the saved replica.
function stage(
	doc: Y.Doc,
	incoming: Uint8Array,
	validate: (doc: Y.Doc) => void,
	expected?: Map<number, number>,
) {
	const candidate = Y.createDocFromUpdateV2(Y.encodeStateAsUpdateV2(doc));
	try {
		Y.applyUpdateV2(candidate, incoming);
		validate(candidate);
		if (
			expected &&
			!covers(Y.decodeStateVector(Y.encodeStateVector(candidate)), expected)
		)
			throw Error('Incomplete peer update.');
	} finally {
		candidate.destroy();
	}
}
export function checkedBytes(
	doc: Y.Doc,
	state: string,
	validate: (doc: Y.Doc) => void,
	expected?: Map<number, number>,
) {
	const incoming = fromBase64(state);
	if (!state || toBase64(incoming) !== state)
		throw Error('Expected base64 Yjs data.');
	stage(doc, incoming, validate, expected);
	return incoming;
}

export function yjsHandle(
	name: string,
	store: Store,
	release: () => void | Promise<void>,
) {
	const handle = replica(
		{ kind: 'yjs', validate: complete },
		name,
		store,
		release,
	);
	const { lifetime } = localStore(handle);
	return Object.assign(handle, {
		// Each observer gets a private delta. Never expose a buffer used by persistence.
		subscribe(listener: (update: Uint8Array) => void) {
			return observe(handle, (bytes) => listener(Uint8Array.from(bytes)));
		},
		state(): Uint8Array {
			if (lifetime.aborted) throw Error('Document closed.');
			return Y.encodeStateAsUpdateV2(store.doc);
		},
		apply(update: Uint8Array): Result<void, StorageError | ExchangeError> {
			if (lifetime.aborted) return documentErrors.DocumentClosed();
			if (store.storageFailed) return documentErrors.StorageFailed();
			try {
				const bytes = Uint8Array.from(update);
				stage(store.doc, bytes, complete);
				Y.applyUpdateV2(store.doc, bytes);
			} catch {
				if (store.storageFailed) return documentErrors.StorageFailed();
				return documentErrors.InvalidUpdate(
					'Expected a complete Yjs V2 update.',
				);
			}
			return Ok(undefined);
		},
	});
}
