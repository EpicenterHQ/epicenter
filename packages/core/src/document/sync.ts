import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Err, isErr, Ok, type Result } from 'wellcrafted/result';

import {
	documentErrors,
	type ExchangeError,
	type OpenError,
	type StorageError,
} from './errors.js';
import { documentLimit } from './limits.js';
import type {
	Destination,
	DocumentHandle,
	DocumentReference,
} from './local.js';
import {
	checkedBytes,
	complete,
	covers,
	localDoc,
	localStore,
	stage,
} from './replica.js';
import { errors, type TransportError } from './transport.js';

type Local = Pick<
	DocumentHandle,
	'name' | 'whenSaved' | 'storageFailed' | 'encodedSize'
>;
type Source = Local | DocumentReference;
export type SyncError =
	OpenError | StorageError | ExchangeError | TransportError;
type PeerError = { name: string; message: string };
type ExchangeInput = {
	stateVector: string;
	update?: string;
	generation?: number;
	format?: 'yjs';
};
export type Change = Required<Pick<ExchangeInput, 'stateVector' | 'update'>>;
export type Exchange<E extends PeerError = PeerError> = (
	input: ExchangeInput,
	options: { signal: AbortSignal },
) => Promise<Result<Change, E>>;

// The capability is carried by a connection, never by an editor or a URL.
const endpoint = Symbol('exchange');
type Target<E extends PeerError = PeerError> = {
	exchange: (name: string) => Exchange<E>;
	watch?: Watch;
	name?: string;
	signal?: AbortSignal;
	destination?: Destination;
	readOnly?: boolean;
	maxBytes?: number;
};

export type DocumentEndpoint = {
	readonly [endpoint]: Readonly<Target<SyncError> & { signal: AbortSignal }>;
};

// Compatibility name for a space that selects a document by local name.
export type AccountPeer = DocumentEndpoint;

/** Bind one already-authorized document. No discovery, deletion or records. */
export function documentEndpoint({
	signal,
	destination,
	exchange,
	watch,
	readOnly = false,
}: {
	signal: AbortSignal;
	destination: Destination;
	exchange: Exchange<SyncError>;
	watch?: Watch;
	readOnly?: boolean;
}): DocumentEndpoint {
	if (!destination.server || !destination.id)
		throw Error('Expected a document destination');
	return {
		[endpoint]: Object.freeze({
			signal,
			destination: Object.freeze({ ...destination }),
			readOnly,
			exchange: () => exchange,
			watch,
		}),
	};
}

export function accountPeer(
	signal: AbortSignal,
	exchange: (name: string) => Exchange<SyncError>,
	readOnly = false,
	destination?: Destination,
	name?: string,
): AccountPeer {
	return {
		[endpoint]: Object.freeze({
			signal,
			exchange,
			readOnly,
			destination,
			name,
		}),
	};
}

/**
 * Bind a fresh replica to one document generation after an explicit reset.
 * Never adopt a newer generation for unsynced local history automatically.
 */
export function atGeneration(
	peer: AccountPeer,
	name: string,
	generation: number,
): AccountPeer {
	const target = peer[endpoint];
	if (target.name !== undefined && target.name !== name)
		throw Error('Wrong document for this generation');
	if (!Number.isSafeInteger(generation) || generation < 1)
		throw Error('Invalid generation');
	return accountPeer(
		target.signal,
		() => {
			const exchange = target.exchange(name);
			return (input, options) => exchange({ ...input, generation }, options);
		},
		target.readOnly,
		target.destination,
		name,
	);
}

type Actions = { sync: Exchange; watch?: Watch };
// Home's action proxy resolves keys on read; `'sync' in peer` is false.
function isActions(peer: Actions | Local): peer is Actions {
	return typeof Reflect.get(peer, 'sync') === 'function';
}
type Remote = Exchange | Actions | AccountPeer;
type Peer = Remote | Source;
// Infer the whole callback before extracting errors, including unions of Err variants.
type ExchangeOf<P extends Peer> = P extends Exchange
	? P
	: P extends Actions
		? P['sync']
		: never;
type Failure<P extends Peer> =
	SyncError | NonNullable<Awaited<ReturnType<ExchangeOf<P>>>['error']>;
export type Watch = (
	input: Pick<Change, 'stateVector'>,
	options: {
		signal: AbortSignal;
		onUpdate: (change: Pick<Change, 'update'>) => void;
	},
) => Promise<unknown>;

const remote = Symbol('remote');
const vector = (doc: Y.Doc) => toBase64(Y.encodeStateVector(doc));

function receive(local: Local, update: string, expected?: Map<number, number>) {
	if (local.storageFailed) return documentErrors.StorageFailed();
	const doc = localDoc(local);
	const bytes = checkedBytes(doc, update, expected);
	Y.applyUpdateV2(doc, bytes, remote);
	return Ok(undefined);
}

function transport(peer: Local): Exchange<SyncError> {
	const doc = localDoc(peer);
	return async ({ stateVector, update }, { signal }) => {
		signal.throwIfAborted();
		if (update !== undefined) {
			const received = receive(peer, update);
			if (received.error) return received;
		}
		const reply = {
			stateVector: vector(doc),
			update: toBase64(Y.encodeStateAsUpdateV2(doc, fromBase64(stateVector))),
		};
		const saved = await peer.whenSaved();
		if (saved.error) return saved;
		signal.throwIfAborted();
		return Ok(reply);
	};
}

// Only a locally detected stale baseline warrants a retry. A remote error
// with the same name must still reach the caller.
const stale = documentErrors.Unacknowledged();

type Replica = {
	doc: Y.Doc;
	whenSaved?: Local['whenSaved'];
	receive: (
		update: string,
		expected: Map<number, number>,
	) => ReturnType<typeof receive>;
};

async function turn<E extends PeerError = never>(
	local: Replica,
	exchange: Exchange<E>,
	signal: AbortSignal,
	peer?: Uint8Array,
) {
	const { doc } = local;
	// Freeze the outbound bytes before waiting. Typing during the wait
	// belongs to a later save and must not hitch a ride on this confirmation.
	const sent = Y.encodeStateVector(doc);
	const input: ExchangeInput = {
		stateVector: toBase64(sent),
		format: 'yjs',
		...(peer && { update: toBase64(Y.encodeStateAsUpdateV2(doc, peer)) }),
	};
	const saved = await local.whenSaved?.();
	if (saved?.error) return saved;
	signal.throwIfAborted();
	const reply = await exchange(input, { signal });
	signal.throwIfAborted();
	if (isErr(reply)) return reply;
	const { data } = reply;
	const next = fromBase64(data.stateVector);
	const acknowledged = Y.decodeStateVector(next);
	if (toBase64(Y.encodeStateVector(acknowledged)) !== data.stateVector)
		return documentErrors.InvalidUpdate('Invalid state vector.');
	if (peer && !covers(acknowledged, Y.decodeStateVector(sent))) return stale;
	const received = local.receive(data.update, acknowledged);
	if (received.error) return received;
	const merged = await local.whenSaved?.();
	return merged?.error ? merged : Ok(next);
}

// A fresh caller first asks what the peer holds. A follower can reuse the
// last acknowledgement. Always send the diff, even for a deletion-only edit.
async function reconcile<E extends PeerError = never>(
	local: Replica,
	exchange: Exchange<E>,
	signal: AbortSignal,
	peer?: Uint8Array,
) {
	if (peer) {
		const reply = await turn(local, exchange, signal, peer);
		if (reply !== stale) return reply;
		// A restored peer may have lost the baseline. Retry the handshake once.
	}
	const since = await turn(local, exchange, signal);
	if (since.data === null) return since;
	return turn(local, exchange, signal, since.data);
}

// Scoped SDK calls return save failures as Results, even during cleanup.
async function withHandle(
	reference: DocumentReference,
	run: (handle: Local) => Promise<Result<void, PeerError>>,
): Promise<Result<void, PeerError>> {
	const { data: handle, error } = await reference.open();
	if (error) return Err(error);
	let closed;
	let result;
	try {
		result = await run(handle);
	} finally {
		closed = await handle.close();
	}
	return closed.error ? closed : result;
}

// Wrap the transport, not the whole sync: a push must recheck the binding
// after the pull. A custom exchange or another local handle has no identity.
async function checkDestination(
	local: Local,
	destination: Destination | undefined,
	action: 'claim' | 'check',
) {
	const { store } = localStore(local);
	if (!store.destination)
		return destination ? errors.AccessDenied() : Ok(undefined);
	try {
		return await store.destination(destination, action);
	} catch {
		return documentErrors.StorageFailed();
	}
}

function guarded(
	local: Local,
	send: Exchange,
	destination?: Destination,
): Exchange {
	return async (input, options) => {
		const checked = await checkDestination(
			local,
			destination,
			input.update === undefined ? 'claim' : 'check',
		);
		if (checked.error) return checked;
		options.signal.throwIfAborted();
		return send(input, options);
	};
}

function exchangeOnce<P extends Peer>(
	local: Source,
	peer: P,
	signal: AbortSignal,
	push: boolean,
): Promise<Result<void, Failure<P>>>;
async function exchangeOnce(
	local: Source,
	peer: Peer,
	signal: AbortSignal,
	push: boolean,
): Promise<Result<void, PeerError>> {
	if (signal.aborted) return errors.Aborted();
	if ('open' in local)
		return withHandle(local, (handle) =>
			exchangeOnce(handle, peer, signal, push),
		);
	if (typeof peer !== 'function' && 'open' in peer)
		return withHandle(peer, (handle) =>
			exchangeOnce(local, handle, signal, push),
		);
	const { error } = await run(local, targetFor(peer), signal, push);
	return error !== null ? Err(error) : Ok(undefined);
}

// Normalize once at the edge. The reconciliation loop sees operations, not
// account, Home action, custom callback or local-replica branches.
function targetFor(peer: Remote | Local): Target {
	if (typeof peer === 'function') return { exchange: () => peer };
	if (endpoint in peer) return { ...peer[endpoint], maxBytes: documentLimit };
	if (isActions(peer))
		return {
			exchange: () => peer.sync.bind(peer),
			get watch() {
				return peer.watch?.bind(peer);
			},
		};
	return {
		signal: localStore(peer).lifetime,
		exchange: () => guarded(peer, transport(peer)),
	};
}

function refuses(
	local: Pick<Local, 'name' | 'encodedSize'>,
	target: Target,
	push: boolean,
) {
	if (target.name !== undefined && target.name !== local.name)
		return documentErrors.DestinationMismatch();
	if (push && target.readOnly) return errors.AccessDenied();
	if (
		push &&
		target.maxBytes !== undefined &&
		local.encodedSize() > target.maxBytes
	)
		return errors.DocumentTooLarge();
}

/** One exchange for a host that already owns persistence and pins the destination.
 * The host validates and commits the returned delta under its own write lock.
 * Dispose the candidate even when the binding changed while awaiting the peer. */
export async function exchangeSnapshot(
	name: string,
	snapshot: Uint8Array,
	peer: DocumentEndpoint,
	signal: AbortSignal,
) {
	const target = peer[endpoint];
	signal = AbortSignal.any([signal, target.signal]);
	let candidate: Y.Doc | undefined;
	try {
		signal.throwIfAborted();
		const refused = refuses(
			{ name, encodedSize: () => snapshot.length },
			{ ...target, maxBytes: documentLimit },
			true,
		);
		if (refused) return refused;
		const doc = Y.createDocFromUpdateV2(snapshot);
		candidate = doc;
		complete(doc);
		const start = Y.encodeStateVector(doc);
		const result = await reconcile(
			{
				doc,
				receive(update, expected) {
					stage(doc, update, expected);
					return Ok(undefined);
				},
			},
			target.exchange(name),
			signal,
		);
		if (result.error) return Err(result.error);
		signal.throwIfAborted();
		const update = Y.encodeStateAsUpdateV2(doc, start);
		candidate = undefined;
		return Ok({ doc, update, [Symbol.dispose]: () => doc.destroy() });
	} catch (cause) {
		if (signal.aborted) return errors.Aborted();
		return errors.SyncFailed(
			cause instanceof Error ? cause.message : undefined,
		);
	} finally {
		candidate?.destroy();
	}
}

async function run(
	local: Local,
	target: Target,
	signal: AbortSignal,
	push: boolean,
	baseline?: Uint8Array,
) {
	try {
		const { store, lifetime } = localStore(local);
		signal = AbortSignal.any(
			target.signal ? [signal, lifetime, target.signal] : [signal, lifetime],
		);
		signal.throwIfAborted();
		const refused = refuses(local, target, push);
		if (refused) return refused;
		if (push) complete(store.doc);
		const exchange = guarded(
			local,
			target.exchange(local.name),
			target.destination,
		);
		const replica: Replica = {
			doc: store.doc,
			whenSaved: () => local.whenSaved(),
			receive: (update, expected) => receive(local, update, expected),
		};
		return push
			? await reconcile(replica, exchange, signal, baseline)
			: await turn(replica, exchange, signal);
	} catch (cause) {
		if (signal.aborted) return errors.Aborted();
		if (local.storageFailed) return documentErrors.StorageFailed();
		return errors.SyncFailed(
			cause instanceof Error ? cause.message : undefined,
		);
	}
}

/** Receive changes without sending local edits. Accounts use the editor's name. */
export function pull<P extends Peer>(
	local: Source,
	peer: P,
	signal = new AbortController().signal,
) {
	return exchangeOnce(local, peer, signal, false);
}

/** Merge histories once. The caller chooses the peer on every exchange. */
export function sync<P extends Peer>(
	local: Source,
	peer: P,
	signal = new AbortController().signal,
) {
	return exchangeOnce(local, peer, signal, true);
}

const interval = 30_000;

/** Send local edits immediately. A watch stream speeds up incoming edits.
 * Stop cancels this connection and leaves the local editor open. */
export function keepSynced<X extends Remote>(
	local: Local,
	remotePeer: X,
	onSync?: (result: Result<void, Failure<X>>) => void,
): () => void;
export function keepSynced(
	local: Local,
	remotePeer: Remote,
	onSync?: (result: Result<void, PeerError>) => void,
) {
	const page =
		'document' in globalThis
			? (Reflect.get(globalThis, 'document') as EventTarget & {
					hidden: boolean;
				})
			: undefined;
	const { store, lifetime: owner } = localStore(local);
	const { doc } = store;
	const target = targetFor(remotePeer);
	const lifetime = new AbortController();
	const signal = AbortSignal.any([
		lifetime.signal,
		owner,
		...(target.signal ? [target.signal] : []),
	]);
	let baseline: Uint8Array | undefined;
	let dirty = false;
	let sending = false;
	let stream: AbortController | undefined;
	let streaming = false;

	async function send() {
		if (signal.aborted) return;
		dirty = true;
		if (sending) return;
		sending = true;
		try {
			while (dirty && !signal.aborted) {
				dirty = false;
				const result = await run(
					local,
					target,
					AbortSignal.any([signal, AbortSignal.timeout(interval)]),
					true,
					baseline,
				);
				if (result.data === null) {
					baseline = undefined;
					if (!signal.aborted) onSync?.(result);
					return;
				}
				baseline = result.data;
				if (!signal.aborted && !dirty) onSync?.(Ok(undefined));
			}
		} finally {
			sending = false;
		}
	}
	function changed(_update: Uint8Array, origin: unknown) {
		if (origin !== remote) void send();
	}

	async function listen() {
		stream?.abort();
		streaming = false;
		stream = undefined;
		if (signal.aborted || page?.hidden) return;
		const watch = target.watch;
		if (!watch || refuses(local, target, true)) return;
		const mine = new AbortController();
		stream = mine;
		try {
			const check = await checkDestination(local, target.destination, 'claim');
			if (check.error || mine.signal.aborted) return;
			await watch(
				{ stateVector: vector(doc) },
				{
					signal: mine.signal,
					onUpdate({ update }) {
						if (mine.signal.aborted) return;
						let result;
						try {
							result = receive(local, update);
						} catch (cause) {
							result = local.storageFailed
								? documentErrors.StorageFailed()
								: documentErrors.InvalidUpdate(
										cause instanceof Error
											? cause.message
											: 'Invalid peer update.',
									);
						}
						if (result.error) {
							mine.abort();
							streaming = false;
							onSync?.(result);
							return;
						}
						streaming = true;
					},
				},
			);
		} catch {
			// A stream is optional. The next tick still exchanges both ways.
		} finally {
			mine.abort();
			if (stream === mine) {
				stream = undefined;
				streaming = false;
			}
		}
	}

	function reconnect() {
		if (!page?.hidden) void send();
		void listen();
	}
	doc.on('updateV2', changed);
	globalThis.addEventListener?.('online', reconnect, { signal });
	page?.addEventListener('visibilitychange', reconnect, {
		signal,
	});
	const timer = setInterval(() => {
		// A healthy stream already catches up on reopen. Poll only when a
		// stream is missing or the last exchange failed.
		if ((!streaming || !baseline) && !page?.hidden) void send();
		void listen();
	}, interval);
	function cleanup() {
		clearInterval(timer);
		stream?.abort();
		doc.off('updateV2', changed);
	}
	if (signal.aborted) cleanup();
	else {
		signal.addEventListener('abort', cleanup, { once: true });
		reconnect();
	}
	return () => lifetime.abort();
}
