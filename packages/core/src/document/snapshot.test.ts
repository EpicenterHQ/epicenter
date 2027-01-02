import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import { documentEndpoint, exchangeSnapshot } from './adapter.js';

const destination = { server: 'https://example.org', id: 'board' };
const snapshot = (doc: Y.Doc) => Y.encodeStateAsUpdateV2(doc);
const reply = (doc: Y.Doc) =>
	Ok({
		stateVector: toBase64(Y.encodeStateVector(doc)),
		update: toBase64(snapshot(doc)),
	});

test('a candidate carries deletes in both directions without touching the live document', async () => {
	const live = new Y.Doc();
	const root = live.get('board', 'board');
	root.setAttr('here', true);
	root.setAttr('there', true);
	const remote = Y.createDocFromUpdateV2(snapshot(live));
	root.deleteAttr('here');
	remote.get('board', 'board').deleteAttr('there');
	const signal = new AbortController().signal;
	const peer = documentEndpoint({
		destination,
		signal,
		async exchange({ update }) {
			if (update) Y.applyUpdateV2(remote, fromBase64(update));
			return reply(remote);
		},
	});
	using candidate = expectOk(
		await exchangeSnapshot('board', snapshot(live), peer, signal),
	);
	expect(root.getAttrs()).toEqual({ there: true });
	expect(remote.get('board', 'board').getAttrs()).toEqual({});
	expect(candidate.doc.get('board', 'board').getAttrs()).toEqual({});
	Y.applyUpdateV2(live, candidate.update);
	expect(root.getAttrs()).toEqual({});
});

test('a bad pull or revoked grant cannot release the snapshot; a missing acknowledgement cannot commit it', async () => {
	const live = new Y.Doc();
	live.get('board', 'board').setAttr('offline', true);
	const remote = new Y.Doc();
	for (const [mode, error, count] of [
		['revoked', 'Aborted', 1],
		['malformed', 'SyncFailed', 1],
		['readOnly', 'AccessDenied', 0],
		['unacknowledged', 'Unacknowledged', 2],
	] as const) {
		const grant = new AbortController();
		let calls = 0;
		const peer = documentEndpoint({
			destination,
			signal: grant.signal,
			readOnly: mode === 'readOnly',
			async exchange() {
				calls++;
				if (mode === 'revoked') grant.abort();
				if (mode === 'malformed')
					return Ok({
						stateVector: toBase64(Y.encodeStateVector(remote)),
						update: toBase64(new Uint8Array([...snapshot(remote), 1])),
					});
				return reply(remote);
			},
		});
		const result = await exchangeSnapshot(
			'board',
			snapshot(live),
			peer,
			new AbortController().signal,
		);
		expect(result.data).toBeNull();
		expect(result.error?.name).toBe(error);
		expect(calls).toBe(count);
	}
});
