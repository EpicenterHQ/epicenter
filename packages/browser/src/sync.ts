import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import type { Result } from 'wellcrafted/result';

import type { LocalDocument } from './cloud-client.js';
import { checkedUpdate, localDoc } from './document.js';

type Local = LocalDocument & { sync?: never };
type Failure = { name: string; message: string };
type Change = { update: string; stateVector: string };
type Exchange = (
	input: { stateVector: string; update?: string },
	options: { signal: AbortSignal },
) => Promise<Result<Change, Failure>>;

type Watch = (
	input: { stateVector: string },
	options: {
		signal: AbortSignal;
		onUpdate: (change: { update: string }) => void;
	},
) => Promise<unknown>;

const remote = Symbol('remote');
const vector = (doc: Y.Doc) => toBase64(Y.encodeStateVector(doc));

function receive(local: Local, update: string) {
	if (local.storageFailed)
		throw Error('Local save failed. Copy your text before leaving.');
	const doc = localDoc(local);
	Y.applyUpdateV2(doc, checkedUpdate(doc, update), remote);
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
	const { data, error } = await exchange(
		{
			stateVector: vector(doc),
			...(peer && { update: toBase64(Y.encodeStateAsUpdateV2(doc, peer)) }),
		},
		{ signal },
	);
	signal.throwIfAborted();
	if (error) throw Object.assign(Error(error.message), { name: error.name });
	const next = fromBase64(data.stateVector);
	if (!next.length || toBase64(next) !== data.stateVector)
		throw Error('Invalid state vector.');
	Y.decodeStateVector(next);
	receive(local, data.update);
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
	const since = peer ?? (await turn(local, exchange, signal));
	return turn(local, exchange, signal, since);
}

/** Receive missing changes without sending any local edits. */
export async function pull(
	local: Local,
	exchange: Exchange,
	signal = new AbortController().signal,
) {
	await turn(local, exchange, signal);
}

/** Exchange a local document once. No subscriptions or background work. */
export async function sync(
	local: Local,
	exchange: Exchange,
	signal = new AbortController().signal,
) {
	await reconcile(local, exchange, signal);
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
				if (!signal.aborted) onSync?.(null);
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
