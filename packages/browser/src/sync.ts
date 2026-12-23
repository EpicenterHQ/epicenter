import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Ok, type Result } from 'wellcrafted/result';

import { type AccountPeer, destination, withAccount } from './account-sync.js';
import { checkedUpdate, covers, localDoc } from './document.js';
import { DocumentError, documentErrors, failure } from './errors.js';
import type { LocalDocument as Local } from './local.js';
import { entries } from './shape.js';

type Failure = { name: string; message: string };
type ExchangeInput = { stateVector: string; update?: string };
export type Change = Required<ExchangeInput>;
export type Exchange = (
	input: ExchangeInput,
	options: { signal: AbortSignal },
) => Promise<Result<Change, Failure>>;

type Peer = Exchange | AccountPeer | Local;
type Watch = (
	input: Pick<Change, 'stateVector'>,
	options: {
		signal: AbortSignal;
		onUpdate: (change: Pick<Change, 'update'>) => void;
	},
) => Promise<unknown>;

const remote = Symbol('remote');
const vector = (doc: Y.Doc) => toBase64(Y.encodeStateVector(doc));

function receive(local: Local, update: string, expected?: Map<number, number>) {
	if (local.storageFailed)
		throw new DocumentError(documentErrors.StorageFailed().error);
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

// Only a locally detected stale baseline warrants a retry. A remote error
// with the same name must still reach the caller.
const stale = documentErrors.Unacknowledged();

function exchangeFailure(error: Failure) {
	return error === stale.error
		? new DocumentError(stale.error)
		: failure(error);
}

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
	const reply = await exchange(
		{
			stateVector: toBase64(sent),
			...(peer && { update: toBase64(Y.encodeStateAsUpdateV2(doc, peer)) }),
		},
		{ signal },
	);
	signal.throwIfAborted();
	if (reply.error) return reply;
	const { data } = reply;
	const next = fromBase64(data.stateVector);
	const acknowledged = Y.decodeStateVector(next);
	if (toBase64(Y.encodeStateVector(acknowledged)) !== data.stateVector)
		throw new DocumentError(
			documentErrors.InvalidUpdate('Invalid state vector.').error,
		);
	if (peer && !covers(acknowledged, Y.decodeStateVector(sent))) return stale;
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
		const reply = await turn(local, exchange, signal, peer);
		if (reply !== stale) return reply;
		// A restored peer may have lost the baseline. Retry the handshake once.
	}
	const since = await turn(local, exchange, signal);
	if (since.error) return since;
	return turn(local, exchange, signal, since.data);
}

async function exchangeOnce(
	local: Local,
	peer: Peer,
	signal: AbortSignal,
	push: boolean,
) {
	async function run(exchange: Exchange, signal: AbortSignal) {
		const result = push
			? await reconcile(local, exchange, signal)
			: await turn(local, exchange, signal);
		if (result.error) throw exchangeFailure(result.error);
	}
	const doc = localDoc(local);
	if (push) entries(doc);
	if (typeof peer === 'function') return run(peer, signal);
	if (destination in peer) return withAccount(local, peer, signal, push, run);
	return run(transport(peer), signal);
}

/** Receive changes without sending local edits. Accounts use the editor's name. */
export function pull(
	local: Local,
	peer: Peer,
	signal = new AbortController().signal,
) {
	return exchangeOnce(local, peer, signal, false);
}

/** Exchange once. Approving an account never starts a background sender. */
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
					if (result.error) throw exchangeFailure(result.error);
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
