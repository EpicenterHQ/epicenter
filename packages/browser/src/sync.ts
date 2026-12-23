import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Err, Ok, type Result } from 'wellcrafted/result';

import { checkedUpdate, covers, localDoc, localStore } from './document.js';
import { documentLimit } from './limits.js';
import type { LocalDocument } from './local.js';
import { entries } from './shape.js';
import { errors } from './transport.js';

type Local = LocalDocument;
export type SyncError = {
	name: string;
	message: string;
	status?: number;
	key?: string | null;
};
type Change = { update: string; stateVector: string };
export type Exchange = (
	input: { stateVector: string; update?: string },
	options: { signal: AbortSignal },
) => Promise<Result<Change, SyncError>>;

// The capability is carried by a connection, never by an editor or a URL.
export const endpoint = Symbol('exchange');
export type AccountPeer = {
	readonly [endpoint]: {
		readonly signal: AbortSignal;
		readonly exchange: (name: string) => Exchange;
		readonly readOnly: boolean;
	};
};

export function accountPeer(
	signal: AbortSignal,
	exchange: (name: string) => Exchange,
	readOnly = false,
): AccountPeer {
	return { [endpoint]: Object.freeze({ signal, exchange, readOnly }) };
}

type Peer = Exchange | AccountPeer | Local;
type Watch = (
	input: { stateVector: string },
	options: {
		signal: AbortSignal;
		onUpdate: (change: { update: string }) => void;
	},
) => Promise<unknown>;

const remote = Symbol('remote');
const vector = (doc: Y.Doc) => toBase64(Y.encodeStateVector(doc));

function receive(local: Local, update: string, expected?: Map<number, number>) {
	if (local.storageFailed)
		throw Error('Local save failed. Copy your text before leaving.');
	const doc = localDoc(local);
	const bytes = checkedUpdate(doc, update, undefined, expected);
	Y.applyUpdateV2(doc, bytes, remote);
}

function transport(peer: Local): Exchange {
	const doc = localDoc(peer);
	return async ({ stateVector, update }, { signal }) => {
		signal.throwIfAborted();
		if (update !== undefined) receive(peer, update);
		await peer.committed();
		signal.throwIfAborted();
		return Ok({
			stateVector: vector(doc),
			update: toBase64(Y.encodeStateAsUpdateV2(doc, fromBase64(stateVector))),
		});
	};
}

const stale = Error('Peer did not acknowledge the sent changes.');

async function turn(
	local: Local,
	exchange: Exchange,
	signal: AbortSignal,
	peer?: Uint8Array,
) {
	const doc = localDoc(local);
	await local.committed();
	signal.throwIfAborted();
	const sent = Y.encodeStateVector(doc);
	const { data, error } = await exchange(
		{
			stateVector: toBase64(sent),
			...(peer && { update: toBase64(Y.encodeStateAsUpdateV2(doc, peer)) }),
		},
		{ signal },
	);
	signal.throwIfAborted();
	if (error) return Err(error);
	const next = fromBase64(data.stateVector);
	const acknowledged = Y.decodeStateVector(next);
	if (toBase64(Y.encodeStateVector(acknowledged)) !== data.stateVector)
		throw Error('Invalid state vector.');
	if (peer && !covers(acknowledged, Y.decodeStateVector(sent))) throw stale;
	receive(local, data.update, acknowledged);
	await local.committed();
	return Ok(next);
}

// A fresh caller first asks what the peer holds. A follower can reuse the
// last acknowledgement. Always send the diff, even for a deletion-only edit.
async function reconcile(
	local: Local,
	exchange: Exchange,
	signal: AbortSignal,
	peer?: Uint8Array,
) {
	if (peer) {
		try {
			return await turn(local, exchange, signal, peer);
		} catch (error) {
			if (error !== stale) throw error;
			// A restored peer may have lost the baseline. Retry the handshake once.
		}
	}
	const since = await turn(local, exchange, signal);
	return since.error ? since : turn(local, exchange, signal, since.data);
}

async function exchangeOnce(
	local: Local,
	peer: Peer,
	signal: AbortSignal,
	push: boolean,
): Promise<Result<void, SyncError>> {
	try {
		const { store, lifetime } = localStore(local);
		if (push) entries(store.doc);
		let exchange: Exchange;
		if (typeof peer === 'function') exchange = peer;
		else if (endpoint in peer) {
			const target = peer[endpoint];
			if (target.readOnly) return errors.AccessDenied();
			if (push && local.encodedSize() > documentLimit)
				return errors.DocumentTooLarge();
			signal = AbortSignal.any([signal, target.signal]);
			exchange = target.exchange(local.name);
		} else exchange = transport(peer);
		signal = AbortSignal.any([signal, lifetime]);
		const { error } = push
			? await reconcile(local, exchange, signal)
			: await turn(local, exchange, signal);
		return error ? Err(error) : Ok(undefined);
	} catch (cause) {
		if (signal.aborted) return errors.Aborted();
		return errors.SyncFailed(
			cause instanceof Error ? cause.message : undefined,
		);
	}
}

/** Receive changes without sending local edits. Accounts use the editor's name. */
export function pull(
	local: Local,
	peer: Peer,
	signal = new AbortController().signal,
) {
	return exchangeOnce(local, peer, signal, false);
}

/** Merge histories once. The caller chooses the peer on every exchange. */
export function sync(
	local: Local,
	peer: Peer,
	signal = new AbortController().signal,
) {
	return exchangeOnce(local, peer, signal, true);
}

const interval = 30_000;

/** Send local edits immediately. A watch stream speeds up incoming edits.
 * Stop cancels this connection and leaves the local editor open. */
export function follow(
	local: Local,
	actions: { sync: Exchange; watch?: Watch },
	onSync?: (error: Error | null) => void,
) {
	const doc = localDoc(local);
	const lifetime = new AbortController();
	const { signal } = lifetime;
	let peer: Uint8Array | undefined;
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
				try {
					const result = await reconcile(
						local,
						actions.sync,
						AbortSignal.any([signal, AbortSignal.timeout(interval)]),
						peer,
					);
					if (result.error) {
						if (!signal.aborted)
							onSync?.(
								Object.assign(Error(result.error.message), result.error),
							);
						peer = undefined;
						return;
					}
					peer = result.data;
				} catch (cause) {
					if (!signal.aborted)
						onSync?.(cause instanceof Error ? cause : Error(String(cause)));
					peer = undefined;
					return;
				}
				if (!signal.aborted && !dirty) onSync?.(null);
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
		if (!actions.watch || signal.aborted || globalThis.document?.hidden) return;
		const mine = new AbortController();
		stream = mine;
		try {
			await actions.watch(
				{ stateVector: vector(doc) },
				{
					signal: mine.signal,
					onUpdate({ update }) {
						if (mine.signal.aborted) return;
						receive(local, update);
						streaming = true;
					},
				},
			);
		} catch {
			// A stream is optional. The next tick still exchanges both ways.
		} finally {
			mine.abort();
			if (stream === mine) streaming = false;
		}
	}

	function reconnect() {
		if (!globalThis.document?.hidden) void send();
		void listen();
	}
	doc.on('updateV2', changed);
	globalThis.addEventListener?.('online', reconnect, { signal });
	globalThis.document?.addEventListener('visibilitychange', reconnect, {
		signal,
	});
	const timer = setInterval(() => {
		// A healthy stream already catches up on reopen. Poll only when a
		// stream is missing or the last exchange failed.
		if ((!streaming || !peer) && !globalThis.document?.hidden) void send();
		void listen();
	}, interval);
	reconnect();
	return () => {
		clearInterval(timer);
		lifetime.abort();
		stream?.abort();
		doc.off('updateV2', changed);
	};
}
