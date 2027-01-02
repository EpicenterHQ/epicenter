import * as Y from '@y/y';
import { Err, Ok } from 'wellcrafted/result';

import { documentLimit } from './limits.js';
import { complete, stage } from './replica.js';
import { type DocumentEndpoint, endpoint, reconcile, refuses } from './sync.js';
import { errors } from './transport.js';

/** One exchange for a host that already owns persistence and pins the destination.
 * The host validates and commits the returned delta under its own write lock.
 * Dispose the candidate even when the binding changed while awaiting the peer. */
export async function exchangeSnapshot(
	name: string,
	snapshot: Uint8Array,
	peer: DocumentEndpoint,
	signal: AbortSignal,
) {
	let candidate: Y.Doc | undefined;
	try {
		const target = peer[endpoint];
		signal = AbortSignal.any([signal, target.signal]);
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
				stateVector: () => Y.encodeStateVector(doc),
				diff: (peer) => Y.encodeStateAsUpdateV2(doc, peer),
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
