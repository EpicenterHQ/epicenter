import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { createDecoder, hasContent } from 'lib0/decoding';
import { Err, Ok, type Result, unwrap } from 'wellcrafted/result';

import { isPlainObject, type JsonValue } from '../json.js';
import {
	documentErrors,
	type ExchangeError,
	type StorageError,
} from './errors.js';
import type { Destination, DocumentCollection, SaveState } from './local.js';
import { plainText, prepareRanges, replaceText } from './text.js';

export type Store = {
	doc: Y.Doc;
	readonly storageFailed: boolean;
	readonly saveState?: SaveState;
	onSaveStateChange?(listener: (state: SaveState) => void): () => void;
	committed?(): Promise<void>;
	destination?(
		target: Destination | undefined,
		action: 'claim' | 'check',
	): Promise<Result<void, ExchangeError>>;
	retrySave?(): void;
	close?(): void | Promise<void>;
};

// Editor identity is independent of credentials. Native objects stay private to the store.
const locals = new WeakMap<object, { store: Store; lifetime: AbortSignal }>();
export function localStore(handle: object) {
	const store = locals.get(handle);
	if (!store) throw Error('Expected a local document.');
	return store;
}
export function localDoc(handle: object) {
	return localStore(handle).store.doc;
}

function replica(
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
		subscribe(listener: () => void) {
			if (signal.aborted || store.doc.isDestroyed)
				throw Error('Document closed.');
			// Yjs passes the update, transaction and live document. Forward no arguments.
			function notify() {
				if (signal.aborted) return;
				try {
					listener();
				} catch (error) {
					globalThis.reportError(error);
				}
			}
			store.doc.on('updateV2', notify);
			return untilClosed(signal, () => {
				store.doc.off('updateV2', notify);
			});
		},
		close,
		async [Symbol.asyncDispose]() {
			unwrap(await close());
		},
	});
	locals.set(handle, { store, lifetime: signal });
	return handle;
}

function untilClosed(signal: AbortSignal, off: () => void) {
	signal.addEventListener('abort', off, { once: true });
	return () => {
		signal.removeEventListener('abort', off);
		off();
	};
}

function lifecycle(name: string, store: Store, signal: AbortSignal) {
	function failure() {
		if (signal.aborted || doc.isDestroyed)
			return documentErrors.DocumentClosed();
		if (store.storageFailed) return documentErrors.StorageFailed();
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
			return untilClosed(
				signal,
				store.onSaveStateChange?.((state) => listener(state)) ?? (() => {}),
			);
		},
		get storageFailed() {
			return signal.aborted || store.storageFailed;
		},
	};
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

// Only mutate an isolated candidate: a failed read can leave partial changes.
export function stage(
	candidate: Y.Doc,
	state: string,
	expected?: Map<number, number>,
) {
	const incoming = fromBase64(state);
	if (!state || toBase64(incoming) !== state)
		throw Error('Expected base64 Yjs data.');
	const decoder = createDecoder(incoming);
	Y.readUpdateV2(decoder, candidate, undefined);
	if (hasContent(decoder)) throw Error('Trailing update data.');
	complete(candidate);
	if (
		expected &&
		!covers(Y.decodeStateVector(Y.encodeStateVector(candidate)), expected)
	)
		throw Error('Incomplete peer update.');
	return incoming;
}
export function checkedBytes(
	doc: Y.Doc,
	state: string,
	expected?: Map<number, number>,
) {
	const candidate = Y.createDocFromUpdateV2(Y.encodeStateAsUpdateV2(doc));
	try {
		return stage(candidate, state, expected);
	} finally {
		candidate.destroy();
	}
}

// Yjs retains attribute values by reference. Copy both directions and reject
// values that cannot round-trip through its object and UTF-8 encoders.
function validKey(key: string) {
	if (typeof key !== 'string' || key === '__proto__' || /\p{Cs}/u.test(key))
		throw Error('Invalid map key.');
}
function detached(value: unknown, depth = 0): JsonValue {
	if (
		value === null ||
		typeof value === 'boolean' ||
		(typeof value === 'number' && Number.isFinite(value))
	)
		return value;
	if (typeof value === 'string' && !/\p{Cs}/u.test(value)) return value;
	if (depth < 64) {
		if (Array.isArray(value))
			return Array.from(value, (item) => detached(item, depth + 1));
		if (isPlainObject(value)) {
			const result: Record<string, JsonValue> = {};
			for (const [key, item] of Object.entries(value)) {
				validKey(key);
				if (key === 'constructor') throw Error('Reserved attribute property.');
				result[key] = detached(item, depth + 1);
			}
			return result;
		}
	}
	throw Error('Expected a plain JSON value.');
}

type Attributes = Record<string, JsonValue>;
type Lens = {
	key: string;
	declared: Set<string>;
	check(fields: Attributes): boolean;
};
export type Lenses = Lens[];

export function yjsHandle(
	name: string,
	store: Store,
	release?: () => void | Promise<void>,
	lenses: Lenses = [],
) {
	const handle = replica(name, store, release);
	const { lifetime } = localStore(handle);
	function active() {
		if (lifetime.aborted) throw Error('Document closed.');
	}
	function blocked() {
		if (lifetime.aborted) return documentErrors.DocumentClosed();
		if (store.storageFailed) return documentErrors.StorageFailed();
	}
	function edit(
		prepare: () => () => void,
		message: string,
	): Result<void, StorageError | ExchangeError> {
		const failure = blocked();
		if (failure) return failure;
		let commit: () => void;
		try {
			commit = prepare();
		} catch {
			return blocked() ?? documentErrors.InvalidUpdate(message);
		}
		// Reading caller-owned data can run getters that close this handle.
		const revoked = blocked();
		if (revoked) return revoked;
		try {
			commit();
		} catch (cause) {
			if (store.storageFailed) return documentErrors.StorageFailed();
			throw cause;
		}
		return Ok(undefined);
	}
	function textView(current: () => Y.Node) {
		function read() {
			active();
			return plainText(current());
		}
		return {
			read,
			insert(index: number, text: string) {
				return edit(() => {
					const node = current();
					const content = plainText(node);
					if (
						!Number.isSafeInteger(index) ||
						index < 0 ||
						index > content.length ||
						/[\uD800-\uDBFF]/.test(content.charAt(index - 1)) ||
						typeof text !== 'string' ||
						/\p{Cs}/u.test(text)
					)
						throw Error();
					return () => {
						if (text) node.insert(index, text);
					};
				}, 'Expected plain text and a valid insertion position.');
			},
			replace(
				expected: string,
				next: string | readonly { from: number; to: number; insert: string }[],
			) {
				return edit(() => {
					if (typeof expected !== 'string') throw Error();
					if (typeof next === 'string') {
						if (/\p{Cs}/u.test(next) || read() !== expected) throw Error();
						const node = current();
						return () => replaceText(node, expected, next);
					}
					if (!Array.isArray(next)) throw Error();
					// Reading caller-owned ranges can run getters. Check the base last.
					const apply = prepareRanges(current(), expected, next);
					if (read() !== expected) throw Error();
					return apply;
				}, 'Expected plain text matching the current view. Read it again before editing.');
			},
		};
	}
	function collection(name: string) {
		active();
		validKey(name);
		const root = store.doc.get(name, name);
		function row(id: string) {
			active();
			validKey(id);
			if (!root.hasAttr(id)) return undefined;
			const value = root.getAttr(id);
			if (!(value instanceof Y.Node) || value.name !== 'row')
				throw Error('Expected a collection row.');
			return value;
		}
		function attributes(node: Y.Node) {
			const fields: Record<string, JsonValue> = {};
			for (const [key, value] of node.attrEntries()) {
				if (typeof key !== 'string')
					throw Error('Expected a string field name.');
				validKey(key);
				fields[key] = detached(value);
			}
			return fields;
		}
		function snapshot(node: Y.Node) {
			return { fields: attributes(node), body: plainText(node) };
		}
		function write(
			id: string,
			fields: Partial<Attributes>,
			mode: 'set' | 'create' | 'patch',
			lens?: Lens,
		) {
			return edit(
				() => {
					const copy = detached(fields);
					if (!isPlainObject(copy)) throw Error();
					const prior = row(id);
					if ((mode === 'create' && prior) || (mode === 'patch' && !prior))
						throw Error();
					const previous = prior ? attributes(prior) : {};
					if (lens) {
						for (const key of Object.keys(copy))
							if (!lens.declared.has(key)) throw Error('Undeclared field.');
						if (!lens.check({ ...previous, ...copy }))
							throw Error('Invalid fields.');
					} else if (prior) plainText(prior);
					return () =>
						store.doc.transact(() => {
							const node = prior ?? root.setAttr(id, new Y.Node('row'));
							if (mode === 'set')
								for (const key of Object.keys(previous))
									if (!Object.hasOwn(copy, key)) node.deleteAttr(key);
							for (const [key, value] of Object.entries(copy))
								node.setAttr(key, value);
						});
				},
				mode === 'create'
					? 'Expected an unused row ID and valid fields.'
					: mode === 'patch'
						? 'Expected an existing row and valid changes.'
						: 'Expected a row ID and JSON fields.',
			);
		}
		const raw = {
			get(id: string) {
				const node = row(id);
				return node ? snapshot(node) : undefined;
			},
			entries() {
				active();
				return Array.from(root.attrKeys(), (id) => {
					if (typeof id !== 'string') throw Error('Expected a string row ID.');
					return [id, snapshot(row(id)!)] as const;
				});
			},
			set(id: string, fields: Record<string, JsonValue>) {
				return write(id, fields, 'set');
			},
			patch(id: string, patch: Record<string, JsonValue>) {
				return write(id, patch, 'patch');
			},
			delete(id: string) {
				return edit(() => {
					const node = row(id);
					if (node) snapshot(node);
					return () => {
						if (node) root.deleteAttr(id);
					};
				}, 'Expected a collection row.');
			},
			text(id: string) {
				const node = row(id);
				if (!node) throw Error('Missing row.');
				return textView(() => {
					if (row(id) !== node) throw Error('Row removed or replaced.');
					return node;
				});
			},
		};
		function typed(schema: Lens): DocumentCollection<Attributes> {
			function read(key: string) {
				try {
					const value = raw.get(key);
					if (value && schema.check(value.fields)) return Ok({ key, ...value });
				} catch (error) {
					if (lifetime.aborted) throw error;
				}
				return Err({
					name: 'InvalidRecord' as const,
					key,
					message: `Incompatible record: ${name}/${key}`,
				});
			}
			return {
				get(key) {
					active();
					validKey(key);
					return root.hasAttr(key) ? read(key) : Ok(null);
				},
				entries() {
					active();
					return Array.from(root.attrKeys(), (key) => read(String(key)));
				},
				create(id: string, fields: Attributes) {
					return write(id, fields, 'create', schema);
				},
				patch(id, changes) {
					return write(id, changes, 'patch', schema);
				},
				delete: raw.delete,
				text: raw.text,
				subscribe(key: string | (() => void), listener?: () => void) {
					active();
					if (typeof key === 'string') validKey(key);
					const notify = typeof key === 'string' ? listener : key;
					if (!notify) throw Error('Expected a listener.');
					// Follow the key, not a node that can be deleted or replaced.
					const observer = root.observeDeep((event, transaction) => {
						if (lifetime.aborted) return;
						if (typeof key === 'string' && !event.keysChanged.has(key)) {
							const current = root.getAttr(key);
							if (
								!(current instanceof Y.Node) ||
								!transaction.changedParentTypes.has(current)
							)
								return;
						}
						try {
							notify();
						} catch (error) {
							globalThis.reportError(error);
						}
					});
					return untilClosed(lifetime, () => root.unobserveDeep(observer));
				},
			};
		}
		return { raw, typed };
	}
	// Binding a root adds it to Y.Doc.share (and thus to Markdown exports).
	// Merely declaring a lens must not change the document.
	const collections: Record<
		string,
		DocumentCollection<Attributes>
	> = Object.create(null);
	for (const lens of lenses) {
		let bound: DocumentCollection<Attributes> | undefined;
		Object.defineProperty(collections, lens.key, {
			enumerable: true,
			get: () => (bound ??= collection(lens.key).typed(lens)),
		});
	}
	return Object.assign(handle, {
		collections,
		collection: (name: string) => collection(name).raw,
		get signal() {
			return lifetime;
		},
		text(root: string) {
			active();
			validKey(root);
			const node = store.doc.get(root, root);
			return textView(() => node);
		},
		map(root: string) {
			active();
			validKey(root);
			function node() {
				active();
				return store.doc.get(root, root);
			}
			function get(key: string): JsonValue | undefined {
				validKey(key);
				const attrs = node();
				return attrs.hasAttr(key) ? detached(attrs.getAttr(key)) : undefined;
			}
			function write(key: string, ...values: [] | [JsonValue]) {
				return edit(() => {
					const copy = values.length ? detached(values[0]) : undefined;
					// A byte-based editor may have placed a shared type here.
					get(key);
					return () => {
						if (copy === undefined) node().deleteAttr(key);
						else node().setAttr(key, copy);
					};
				}, 'Expected a valid key and a plain JSON attribute.');
			}
			return {
				get,
				entries(): [string, JsonValue][] {
					return Array.from(node().attrEntries(), ([key, item]) => [
						String(key),
						detached(item),
					]);
				},
				set(key: string, value: JsonValue) {
					return write(key, value);
				},
				delete(key: string) {
					return write(key);
				},
			};
		},
	});
}
