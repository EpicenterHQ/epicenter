import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Err, Ok } from 'wellcrafted/result';

import { cloudCapacity, insertBatch, documentValues } from './document';
import { follow } from './sync';
import { handles } from './cloud-client';
import { local, pull, sync } from './index';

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
	const studio = documentValues({ doc: new Y.Doc(), storageFailed: false });
	const peer = replica();
	await insertBatch(studio, [['key', value]]);
	await sync(studio, peer.exchange);
	expect(peer.values.entries()).toEqual([['key', value]]);
	expect(cloudCapacity(studio).bytes).toBeGreaterThan(0);
	await expect(
		insertBatch(studio, [['large', { fields: {}, body: 'x'.repeat(524288) }]]),
	).rejects.toThrow('512 KiB');
	expect(studio.get('large')).toBeUndefined();
});

test('a remote reference is inert and reopens only its own replica', async () => {
	let requests = 0;
	const cloud = (path: string) =>
		handles(path, async () => {
			requests++;
			return new Response(null, { status: 403 });
		});
	const a = cloud('https://example.org/a/').document('tasks');
	const b = cloud('https://example.org/b/').document('tasks');
	const copy = await local.document(a);
	await copy.set('private', value);
	expect(
		await local.document(cloud('https://example.org/a/').document('tasks')),
	).toBe(copy);
	expect((await local.document(b)).entries()).toEqual([]);
	expect((await local.document('tasks')).entries()).toEqual([]);
	expect(requests).toBe(0);
	await expect(sync(copy, a)).rejects.toMatchObject({ name: 'AccessDenied' });
	expect(copy.get('private')).toEqual(value);
	expect(requests).toBe(1);
});

test('local to local sync sends deletions and does not keep following', async () => {
	const a = await local.document('one'),
		b = await local.document('two');
	await a.set('a', value);
	await b.set('b', value);
	await sync(a, b);
	expect(a.entries()).toEqual(b.entries());
	await a.delete('a');
	expect(b.get('a')).toEqual(value);
	await sync(b, a);
	expect(b.get('a')).toBeUndefined();
});

test('incomplete acknowledgements fail instead of claiming success', async () => {
	const a = replica();
	await a.values.set('a', value);
	const b = replica();
	await expect(
		sync(a.values, ({ stateVector }) => b.exchange({ stateVector })),
	).rejects.toThrow('acknowledge');
});

test('a missing watch cannot block a send, including edits during an upload', async () => {
	const a = replica().values;
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const reports: number[] = [];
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
			reports.push(b.calls.length);
			ready.resolve();
		},
	);
	try {
		await ready.promise;
		expect(reports).toEqual([3]);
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

test('a malformed reply cannot modify the local editor', async () => {
	const a = replica(),
		b = replica();
	await b.values.set('new', value);
	const change = await b.exchange({ stateVector: 'AA==' });
	await expect(
		sync(a.values, async () => Ok({ ...change.data!, stateVector: 'AAA=' })),
	).rejects.toThrow('Invalid state vector');
	await expect(
		sync(a.values, async () =>
			Ok({ ...change.data!, update: toBase64(Y.encodeStateAsUpdateV2(a.doc)) }),
		),
	).rejects.toThrow('Incomplete peer update');
	expect(a.values.entries()).toEqual([]);
});

test('follow re-probes a restored peer before reporting the pending edit saved', async () => {
	const a = replica();
	let b = replica();
	await a.values.set('old', value);
	const ready = Promise.withResolvers<void>();
	const saved = Promise.withResolvers<void>();
	let first = true;
	const stop = follow(
		a.values,
		{ sync: (input) => b.exchange(input) },
		(error) => {
			const pending = first ? ready : saved;
			first = false;
			if (error) pending.reject(error);
			else pending.resolve();
		},
	);
	try {
		await ready.promise;
		b = replica();
		const independent = replica();
		await independent.values.set('other', value);
		Y.applyUpdateV2(a.doc, Y.encodeStateAsUpdateV2(independent.doc));
		await saved.promise;
		expect(b.calls).toEqual([true, false, true]);
		expect(b.values.entries()).toEqual(a.values.entries());
	} finally {
		stop();
	}
});
