import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Err, Ok } from 'wellcrafted/result';

import { connectedValues, documentValues, studioValues } from './document';
import { follow, local, pull, sync } from './index';

function replica() {
	const doc = new Y.Doc();
	const values = documentValues({ doc, storageFailed: false });
	const calls: boolean[] = [];
	async function exchange({
		stateVector,
		update,
	}: {
		stateVector: string;
		update?: string;
	}) {
		calls.push(!!update);
		if (update) Y.applyUpdateV2(doc, fromBase64(update));
		return Ok({
			stateVector: toBase64(Y.encodeStateVector(doc)),
			update: toBase64(Y.encodeStateAsUpdateV2(doc, fromBase64(stateVector))),
		});
	}
	return { values, doc, exchange, calls };
}
const value = { fields: {}, body: 'First' };

test('one call exchanges both ways without a stream and leaves no subscription', async () => {
	const a = await local.document('once');
	const b = replica();
	await a.set('left', value);
	await b.values.set('right', value);
	await sync(a, b.exchange);
	expect(b.calls).toEqual([false, true]);
	expect(a.entries()).toEqual(b.values.entries());
	await a.delete('right');
	await b.values.set('left', { body: 'Second' });
	expect(b.values.get('right')).toEqual(value);
	await sync(a, b.exchange);
	expect(b.values.get('right')).toBeUndefined();
	expect(a.get('left')?.body).toBe('Second');
});

test('a failed push can be retried after the peer committed it', async () => {
	const a = replica().values;
	const b = replica();
	await a.set('key', value);
	await expect(
		sync(a, async (input) => {
			const result = await b.exchange(input);
			return input.update
				? Err({ name: 'Dropped', message: 'Lost reply' })
				: result;
		}),
	).rejects.toThrow('Lost reply');
	await sync(a, b.exchange);
	expect(b.values.entries()).toEqual([['key', value]]);
});

test('Studio uses incremental sync with Cloud batch checks on the same replica', async () => {
	const studio = studioValues({ doc: new Y.Doc(), storageFailed: false });
	const peer = replica();
	await studio.insert([['key', value]]);
	await sync(studio, peer.exchange);
	expect(peer.values.entries()).toEqual([['key', value]]);
	expect(studio.capacity().bytes).toBeGreaterThan(0);
	await expect(
		studio.insert([['large', { fields: {}, body: 'x'.repeat(524288) }]]),
	).rejects.toThrow('512 KiB');
	expect(studio.get('large')).toBeUndefined();
});

test('account handles cannot be redirected even by a JavaScript caller', async () => {
	const account = connectedValues(
		{ doc: new Y.Doc(), storageFailed: false },
		async () => '',
	);
	const b = replica();
	// @ts-expect-error Account documents already have a destination.
	await expect(sync(account, b.exchange)).rejects.toThrow('local document');
	expect(b.calls).toHaveLength(0);
});

test('a missing watch cannot block a send, including edits during an upload', async () => {
	const a = replica().values;
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const settled = Promise.withResolvers<void>();
	const stop = follow(
		a,
		{
			async sync(input) {
				const reply = await b.exchange(input);
				if (b.calls.length === 2) await a.set('another', value);
				return reply;
			},
		},
		(error) => {
			if (error) throw error;
			if (b.calls.length === 2) ready.resolve();
			else settled.resolve();
		},
	);
	try {
		await ready.promise;
		await settled.promise;
		expect(b.calls).toEqual([false, true, true]);
		expect(b.values.get('another')).toEqual(value);
	} finally {
		stop();
	}
	await a.delete('another');
	await Bun.sleep(0);
	expect(b.calls).toHaveLength(3);
	expect(a.entries()).toEqual([]);
});

test('a stream can push edits, then fail without suppressing ordinary uploads', async () => {
	const a = replica().values;
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const sent = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	let push!: (change: { update: string }) => void;
	const stop = follow(
		a,
		{
			sync: b.exchange,
			async watch(_, { onUpdate }) {
				push = onUpdate;
				await stopped.promise;
				throw Error('Stream ended');
			},
		},
		(error) => {
			if (error) throw error;
			if (b.calls.length === 2) ready.resolve();
			else sent.resolve();
		},
	);
	try {
		await ready.promise;
		await b.values.set('remote', value);
		push({ update: toBase64(Y.encodeStateAsUpdateV2(b.doc)) });
		expect(a.get('remote')).toEqual(value);
		stopped.resolve();
		await Bun.sleep(0);
		expect(b.calls).toHaveLength(2);
		await a.delete('remote');
		await sent.promise;
		expect(b.values.entries()).toEqual([]);
	} finally {
		stop();
	}
});

test('stop aborts requests and ignores late stream and exchange replies', async () => {
	const a = replica().values;
	const b = replica();
	await b.values.set('late', value);
	const pending = Promise.withResolvers<void>();
	const started = Promise.withResolvers<AbortSignal>();
	let watchSignal!: AbortSignal;
	let reports = 0;
	const stop = follow(
		a,
		{
			async sync(input, { signal }) {
				started.resolve(signal);
				await pending.promise;
				return b.exchange(input);
			},
			async watch(_, { signal, onUpdate }) {
				watchSignal = signal;
				await pending.promise;
				onUpdate({ update: toBase64(Y.encodeStateAsUpdateV2(b.doc)) });
			},
		},
		() => reports++,
	);
	const sendSignal = await started.promise;
	stop();
	expect(sendSignal.aborted && watchSignal.aborted).toBe(true);
	pending.resolve();
	await Bun.sleep(0);
	expect(a.entries()).toEqual([]);
	expect(reports).toBe(0);
});

test('pull preserves unsent edits and never uploads a change', async () => {
	const a = replica().values;
	const b = replica();
	await a.set('private', value);
	await b.values.set('remote', value);
	await pull(a, b.exchange);
	expect(b.calls).toEqual([false]);
	expect(b.values.get('private')).toBeUndefined();
	expect(a.get('private')).toEqual(value);
	expect(a.get('remote')).toEqual(value);
});
