import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Ok, type Result } from 'wellcrafted/result';

import { errors } from './transport.js';
import { entries } from './shape.js';
import type { LocalDocument } from './cloud-client.js';
import { checkedUpdate, covers, localDoc } from './document.js';

type Local = LocalDocument;
type Failure = { name: string; message: string };
type Change = { update: string; stateVector: string };
export type Exchange = (
	input: { stateVector: string; update?: string },
	options: { signal: AbortSignal },
) => Promise<Result<Change, Failure>>;

/** A stable replica address and a single transport operation. No editor or credentials on disk. */
export type RemoteDocument = {
	readonly address: string;
	readonly limit?: number;
	readonly exchange: Exchange;
};

type Peer = Exchange | RemoteDocument | Local;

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

function transport(peer: Peer): Exchange {
	if (typeof peer === 'function') return peer;
	if ('exchange' in peer) return peer.exchange;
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
	if (error) throw Object.assign(Error(error.message), error);
	const next = fromBase64(data.stateVector);
	const acknowledged = Y.decodeStateVector(next);
	if (toBase64(Y.encodeStateVector(acknowledged)) !== data.stateVector)
		throw Error('Invalid state vector.');
	if (peer && !covers(acknowledged, Y.decodeStateVector(sent))) throw stale;
	receive(local, data.update, acknowledged);
	await local.committed();
	return next;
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
	return turn(local, exchange, signal, since);
}

/** Receive missing changes without sending any local edits. */
export async function pull(
	local: Local,
	peer: Peer,
	signal = new AbortController().signal,
) {
	await turn(local, transport(peer), signal);
}

/** Exchange a local document once. No subscriptions or background work. */
export async function sync(
	local: Local,
	peer: Peer,
	signal = new AbortController().signal,
) {
	const doc = localDoc(local);
	entries(doc);
	if (
		typeof peer !== 'function' &&
		'limit' in peer &&
		peer.limit !== undefined &&
		Y.encodeStateAsUpdateV2(doc).length > peer.limit
	) {
		const { error } = errors.DocumentTooLarge();
		throw Object.assign(Error(error.message), error);
	}
	await reconcile(local, transport(peer), signal);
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
					peer = await reconcile(
						local,
						actions.sync,
						AbortSignal.any([signal, AbortSignal.timeout(interval)]),
						peer,
					);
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
