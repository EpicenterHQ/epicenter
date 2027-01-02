import { expect, spyOn, test } from 'bun:test';

import { accountPeer, documentLimit, handles } from '@epicenter/core/adapter';
import * as http from '@epicenter/core/http';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import { localDoc, yjsHandle } from '../../core/dist/document/replica.js';
import {
	document,
	keepSynced,
	pull,
	removeDocument,
	sync,
	type SyncError,
} from './index';

function replica() {
	const doc = new Y.Doc();
	const values = yjsHandle('fixture', { doc, storageFailed: false });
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
const value = 'First';

test('a lazy Home action group exposes sync by property access, not enumeration', async () => {
	const remote = replica();
	await using doc = expectOk(await document('home-actions').open());
	const actions = new Proxy({} as { sync: typeof remote.exchange }, {
		get: (_, key) => (key === 'sync' ? remote.exchange : undefined),
	});
	expectOk(remote.values.map('items').set('from-home', value));
	expectOk(await pull(doc, actions));
	expect(doc.map('items').get('from-home')).toBe(value);
	expectOk(doc.map('items').set('from-browser', value));
	expectOk(await sync(doc, actions));
	expect(remote.values.map('items').get('from-browser')).toBe(value);
	expectOk(await remote.values.close());
});

test('one call exchanges both ways without a stream and leaves no subscription', async () => {
	const a = expectOk(await document('once').open());
	const b = replica();
	expectOk(await a.map('items').set('left', value));
	expectOk(await b.values.map('items').set('right', value));
	expect((await sync(a, b.exchange)).error).toBeNull();
	expect(b.calls).toEqual([false, true]);
	expect(a.map('items').entries().sort()).toEqual(
		b.values.map('items').entries().sort(),
	);
	expectOk(await a.map('items').delete('right'));
	expectOk(await b.values.map('items').set('left', 'Second'));
	expect(b.values.map('items').get('right')).toEqual(value);
	expect((await sync(a, b.exchange)).error).toBeNull();
	expect(b.values.map('items').get('right')).toBeUndefined();
	expect(a.map('items').get('left')).toBe('Second');
});

test('a failed push can be retried after the peer committed it', async () => {
	const a = replica().values;
	const b = replica();
	expectOk(await a.map('items').set('key', value));
	expect(
		(
			await sync(a, async (input) => {
				const result = await b.exchange(input);
				return input.update
					? Err({ name: 'Dropped', message: 'Lost reply' })
					: result;
			})
		).error?.message,
	).toContain('Lost reply');
	expect((await sync(a, b.exchange)).error).toBeNull();
	expect(b.values.map('items').entries()).toEqual([['key', value]]);
});

test('local to local sync sends deletions and does not keep following', async () => {
	const a = expectOk(await document('one').open()),
		b = expectOk(await document('two').open());
	expectOk(await a.map('items').set('a', value));
	expectOk(await b.map('items').set('b', value));
	expect((await sync(a, b)).error).toBeNull();
	expect(a.map('items').entries().sort()).toEqual(
		b.map('items').entries().sort(),
	);
	expectOk(await a.map('items').delete('a'));
	expect(b.map('items').get('a')).toEqual(value);
	expect((await sync(b, a)).error).toBeNull();
	expect(b.map('items').get('a')).toBeUndefined();
});

test('incomplete acknowledgements fail instead of claiming success', async () => {
	const a = replica();
	expectOk(await a.values.map('items').set('a', value));
	const b = replica();
	expect(
		(await sync(a.values, ({ stateVector }) => b.exchange({ stateVector })))
			.error?.message,
	).toContain('acknowledge');
});

test('one-shot operations use only the exchange of a watching peer', async () => {
	const a = replica().values;
	const b = replica();
	let watches = 0;
	const peer = {
		sync: b.exchange,
		async watch() {
			watches++;
		},
	};
	expectOk(a.map('items').set('local', value));
	expectOk(await pull(a, peer));
	expect(b.calls).toEqual([false]);
	expectOk(await sync(a, peer));
	expect(b.values.map('items').get('local')).toBe(value);
	expect(watches).toBe(0);
});

const destination = { server: 'https://example.org', id: 'one' };

test('a single authorized document watches only its pinned replica and stops on disconnect', async () => {
	await using doc = expectOk(await document('direct-watch').open());
	const server = replica();
	const controller = new AbortController();
	const watching =
		Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
	let cancelled = false;
	let requests = 0;
	const peer = (id: string, generation = 1, readOnly = false) =>
		http.document('https://example.org/board', {
			async send(_url, init) {
				requests++;
				const body = JSON.parse(String(init.body));
				if (
					new Headers(init.headers).get('accept') === 'application/x-ndjson'
				) {
					return new Response(
						new ReadableStream<Uint8Array>({
							start(c) {
								watching.resolve(c);
							},
							cancel() {
								cancelled = true;
							},
						}),
						{ headers: { 'content-type': 'application/x-ndjson' } },
					);
				}
				return Response.json({
					...expectOk(await server.exchange(body)),
					generation: body.generation,
				});
			},
			signal: controller.signal,
			documentId: id,
			generation,
			readOnly,
		});
	expectOk(await pull(doc, peer('one', 1, true)));
	expect(requests).toBe(1);
	for (const [other, error] of [
		[peer('two'), 'DestinationMismatch'],
		[peer('one', 2), 'DestinationMismatch'],
		[peer('one', 1, true), 'AccessDenied'],
	] as const) {
		const report = Promise.withResolvers<string>();
		const stop = keepSynced(doc, other, (r) =>
			report.resolve(r.error?.name ?? 'ok'),
		);
		try {
			expect(await report.promise).toBe(error);
		} finally {
			stop();
		}
	}
	expect(requests).toBe(1);
	const ready = Promise.withResolvers<void>();
	const stop = keepSynced(doc, peer('one'), (r) =>
		r.error ? ready.reject(r.error) : ready.resolve(),
	);
	try {
		const stream = await watching.promise;
		await ready.promise;
		expectOk(server.values.map('items').set('live', value));
		const update = toBase64(Y.encodeStateAsUpdateV2(server.doc));
		const line = new TextEncoder().encode(JSON.stringify({ update }) + '\n');
		stream.enqueue(line.slice(0, 5));
		stream.enqueue(line.slice(5));
		await Bun.sleep(0);
		expect(doc.map('items').get('live')).toBe(value);
		controller.abort();
		await Bun.sleep(0);
		expect(cancelled).toBe(true);
		const before = requests;
		expectOk(doc.map('items').set('after', value));
		await Bun.sleep(0);
		expect(requests).toBe(before);
	} finally {
		stop();
	}
});

test('following a space uses the document name and stops on disconnect', async () => {
	await using doc = expectOk(await document('follow-space').open());
	const b = replica();
	const connection = new AbortController();
	const started = Promise.withResolvers<AbortSignal>();
	const pending = Promise.withResolvers<void>();
	const paths: string[] = [];
	const space = handles(
		async (path, init) => {
			paths.push(path);
			if (paths.length === 3) {
				started.resolve(init.signal!);
				await pending.promise;
			}
			return Response.json(
				expectOk(await b.exchange(JSON.parse(String(init.body)))),
			);
		},
		connection.signal,
		destination,
	);
	expectOk(doc.map('items').set('before', value));
	expect(paths).toEqual([]);
	const ready = Promise.withResolvers<void>();
	let reports = 0;
	const stop = keepSynced(doc, space, ({ error }) => {
		reports++;
		if (error) ready.reject(error);
		else ready.resolve();
	});
	try {
		await ready.promise;
		expect(b.values.map('items').get('before')).toBe(value);
		expectOk(doc.map('items').set('edit', value));
		const signal = await started.promise;
		connection.abort();
		expect(signal.aborted).toBe(true);
		expectOk(b.values.map('items').set('late', value));
		pending.resolve();
		expectOk(doc.map('items').set('offline', value));
		await Bun.sleep(0);
		expect(doc.map('items').get('late')).toBeUndefined();
		expect(paths).toEqual(Array(3).fill('documents/follow-space/sync'));
		expect(reports).toBe(1);
	} finally {
		pending.resolve();
		stop();
	}
});

test('a bound document refuses other spaces and unmanaged exchanges before sending or watching', async () => {
	await using doc = expectOk(await document('follow-bound').open());
	const b = replica();
	const signal = new AbortController().signal;
	const original = accountPeer(signal, () => b.exchange, true, destination);
	expectOk(await pull(doc, original));
	const other = accountPeer(signal, () => b.exchange, false, {
		...destination,
		id: 'two',
	});
	let watches = 0;
	const actions = {
		sync: b.exchange,
		async watch() {
			watches++;
		},
	};
	expect((await sync(doc, actions)).error?.name).toBe('DestinationMismatch');
	for (const peer of [original, other, actions, b.exchange]) {
		const reported = Promise.withResolvers<SyncError | null>();
		const stop = keepSynced(doc, peer, ({ error }) => reported.resolve(error));
		try {
			expect((await reported.promise)?.name).toBe(
				peer === original ? 'AccessDenied' : 'DestinationMismatch',
			);
		} finally {
			stop();
		}
	}
	expect(b.calls).toEqual([false]);
	expect(watches).toBe(0);
});

test('keepSynced checks account size again after an initial successful exchange', async () => {
	const a = replica();
	const b = replica();
	const space = accountPeer(new AbortController().signal, () => b.exchange);
	const ready = Promise.withResolvers<void>();
	const failed = Promise.withResolvers<SyncError>();
	const stop = keepSynced(a.values, space, ({ error }) => {
		if (error) failed.resolve(error);
		else ready.resolve();
	});
	try {
		await ready.promise;
		expectOk(a.values.map('items').set('large', 'x'.repeat(documentLimit)));
		expect((await failed.promise).name).toBe('DocumentTooLarge');
		expect(b.calls).toEqual([false, true]);
	} finally {
		stop();
	}
});

test('a missing watch cannot block a send, including edits during an upload', async () => {
	const a = replica().values;
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const reports: number[] = [];
	const stop = keepSynced(
		a,
		{
			async sync(input) {
				const reply = await b.exchange(input);
				if (b.calls.length === 2)
					expectOk(await a.map('items').set('another', value));
				return reply;
			},
		},
		({ error }) => {
			if (error) throw error;
			reports.push(b.calls.length);
			ready.resolve();
		},
	);
	try {
		await ready.promise;
		expect(reports).toEqual([3]);
		expect(b.calls).toEqual([false, true, true]);
		expect(b.values.map('items').get('another')).toEqual(value);
	} finally {
		stop();
	}
	expectOk(await a.map('items').delete('another'));
	await Bun.sleep(0);
	expect(b.calls).toHaveLength(3);
	expect(a.map('items').entries()).toEqual([]);
});

test('a stream can push edits, then fail without suppressing ordinary uploads', async () => {
	const a = replica().values;
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const sent = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	let push!: (change: { update: string }) => void;
	const stop = keepSynced(
		a,
		{
			sync: b.exchange,
			async watch(_, { onUpdate }) {
				push = onUpdate;
				await stopped.promise;
				throw Error('Stream ended');
			},
		},
		({ error }) => {
			if (error) throw error;
			if (b.calls.length === 2) ready.resolve();
			else sent.resolve();
		},
	);
	try {
		await ready.promise;
		expectOk(await b.values.map('items').set('remote', value));
		push({ update: toBase64(Y.encodeStateAsUpdateV2(b.doc)) });
		expect(a.map('items').get('remote')).toEqual(value);
		stopped.resolve();
		await Bun.sleep(0);
		expect(b.calls).toHaveLength(2);
		expectOk(await a.map('items').delete('remote'));
		await sent.promise;
		expect(b.values.map('items').entries()).toEqual([]);
	} finally {
		stop();
	}
});

test('stop aborts requests and ignores late stream and exchange replies', async () => {
	const a = replica().values;
	const b = replica();
	expectOk(await b.values.map('items').set('late', value));
	const pending = Promise.withResolvers<void>();
	const started = Promise.withResolvers<AbortSignal>();
	let watchSignal!: AbortSignal;
	let reports = 0;
	const stop = keepSynced(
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
	expect(a.map('items').entries()).toEqual([]);
	expect(reports).toBe(0);
});

test('pull preserves unsent edits and never uploads a change', async () => {
	const a = replica().values;
	const b = replica();
	expectOk(await a.map('items').set('private', value));
	expectOk(await b.values.map('items').set('remote', value));
	expect((await pull(a, b.exchange)).error).toBeNull();
	expect(b.calls).toEqual([false]);
	expect(b.values.map('items').get('private')).toBeUndefined();
	expect(a.map('items').get('private')).toEqual(value);
	expect(a.map('items').get('remote')).toEqual(value);
});

test('a malformed reply cannot modify the local editor', async () => {
	const a = replica(),
		b = replica();
	expectOk(await b.values.map('items').set('new', value));
	const change = await b.exchange({ stateVector: 'AA==' });
	expect(
		(
			await sync(a.values, async () =>
				Ok({ ...change.data!, stateVector: 'AAA=' }),
			)
		).error?.message,
	).toContain('Invalid state vector');
	expect(
		(
			await sync(a.values, async () =>
				Ok({
					...change.data!,
					update: toBase64(Y.encodeStateAsUpdateV2(a.doc)),
				}),
			)
		).error?.message,
	).toContain('Incomplete peer update');
	expect(a.values.map('items').entries()).toEqual([]);
});

test('keepSynced re-probes a restored peer before reporting the pending edit saved', async () => {
	const a = replica();
	let b = replica();
	expectOk(await a.values.map('items').set('old', value));
	const ready = Promise.withResolvers<void>();
	const saved = Promise.withResolvers<void>();
	let first = true;
	const stop = keepSynced(
		a.values,
		{ sync: (input) => b.exchange(input) },
		({ error }) => {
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
		expectOk(await independent.values.map('items').set('other', value));
		Y.applyUpdateV2(a.doc, Y.encodeStateAsUpdateV2(independent.doc));
		await saved.promise;
		expect(b.calls).toEqual([true, false, true]);
		expect(b.values.map('items').entries().sort()).toEqual(
			a.values.map('items').entries().sort(),
		);
	} finally {
		stop();
	}
});
test('custom errors keep their metadata through one-shot and continuous exchange', async () => {
	const { values } = replica();
	const error = { name: 'Paused', message: 'Wait', retryAfter: 10 } as const;
	const exchange = async () => Err(error);
	for (const peer of [exchange, { sync: exchange }]) {
		const sent = await sync(values, peer);
		const received = await pull(values, peer);
		if (sent.error?.name === 'Paused') expect(sent.error.retryAfter).toBe(10);
		if (received.error?.name === 'Paused')
			expect(received.error.retryAfter).toBe(10);
		expect(sent.error).toBe(error);
		expect(received.error).toBe(error);
		const reported = Promise.withResolvers<typeof error>();
		const stop = keepSynced(values, peer, ({ error }) => {
			if (error?.name === 'Paused') reported.resolve(error);
			else reported.reject(error);
		});
		try {
			expect(await reported.promise).toBe(error);
		} finally {
			stop();
		}
	}
});

test('a peer reporting an error named Unacknowledged does not trigger a retry', async () => {
	const a = replica();
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const failed = Promise.withResolvers<{ message: string }>();
	let attempts = 0;
	const stop = keepSynced(
		a.values,
		{
			sync: async (input) => {
				if (b.calls.length < 2) return b.exchange(input);
				attempts++;
				return Err({ name: 'Unacknowledged', message: 'Remote refusal' });
			},
		},
		({ error }) => {
			if (error) failed.resolve(error);
			else ready.resolve();
		},
	);
	try {
		await ready.promise;
		expectOk(await a.values.map('items').set('new', value));
		expect((await failed.promise).message).toBe('Remote refusal');
		expect(attempts).toBe(1);
	} finally {
		stop();
	}
});

test('typing during a save cannot enter an upload confirmed by an earlier write', async () => {
	const pending = Promise.withResolvers<void>();
	const saving = Promise.withResolvers<void>();
	let saves = 0;
	const handle = yjsHandle('snapshot', {
		doc: new Y.Doc(),
		storageFailed: false,
		async committed() {
			if (++saves === 3) {
				saving.resolve();
				await pending.promise;
			}
		},
	});
	const sink = replica();
	const result = sync(handle, sink.exchange);
	await saving.promise;
	const write = handle.map('items').set('later', value);
	pending.resolve();
	expectOk(await result);
	expectOk(await write);
	expect(sink.values.map('items').get('later')).toBeUndefined();
	expectOk(await sync(handle, sink.exchange));
	expect(sink.values.map('items').get('later')).toEqual(value);
});

function snapshot(handle: object) {
	return Y.encodeStateAsUpdateV2(localDoc(handle));
}
function incoming(doc: Y.Doc, bytes = Y.encodeStateAsUpdateV2(doc)) {
	return async () =>
		Ok({
			stateVector: toBase64(Y.encodeStateVector(doc)),
			update: toBase64(bytes),
		});
}

test('drawing boards reject incomplete edits', async () => {
	const ref = document('drawing');
	await using board = expectOk(await ref.open());
	const drawing = new Y.Doc();
	const shapes = drawing.get('shapes', 'shapes');
	shapes.setAttr('A', [1, 2]);
	const clock = Y.encodeStateVector(drawing);
	shapes.setAttr('a', [3, 4]);
	const tail = Y.encodeStateAsUpdateV2(drawing, clock);
	const empty = snapshot(board);
	for (const bytes of [tail, new Uint8Array([1])]) {
		expect((await pull(board, incoming(drawing, bytes))).error).not.toBeNull();
		expect(snapshot(board)).toEqual(empty);
	}
	expectOk(await pull(board, incoming(drawing)));
	const other = replica();
	const handshake: string[] = [];
	const account = handles(async (path, init) => {
		expect(path).toBe('documents/drawing/sync');
		const input = JSON.parse(String(init.body));
		handshake.push(input.format ?? 'missing');
		const reply = await other.exchange(input);
		return Response.json(reply.data);
	});
	expectOk(await sync(ref, account));
	expect(handshake).toEqual(['yjs', 'yjs']);
	expect(other.doc.get('shapes', 'shapes').getAttr('a')).toEqual([3, 4]);
	expectOk(await board.close());
	expect(() => board.collection('shapes')).toThrow();
	expectOk(await removeDocument('drawing'));
	drawing.destroy();
	other.doc.destroy();
});

test('subscriptions notify without exposing updates or native objects', async () => {
	await using board = expectOk(await document('preview').open());
	await using source = expectOk(await document('source-board').open());
	const changes: unknown[][] = [];
	const off = board.subscribe((...args) => changes.push(args));
	expectOk(source.map('dots').set('one', 1));
	expectOk(await pull(board, source));
	expect(board.map('dots').get('one')).toBe(1);
	expectOk(board.map('dots').delete('one'));
	off();
	expectOk(board.map('dots').set('two', 2));
	expect(changes).toEqual([[], []]);
});

test('a truncated update can mutate raw Yjs before throwing but cannot touch a board', async () => {
	const source = new Y.Doc();
	source.get('dots', 'dots').setAttr('x', true);
	const state = Y.encodeStateAsUpdateV2(source);
	const truncated = state.slice(0, -1);
	const raw = new Y.Doc();
	expect(() => Y.applyUpdateV2(raw, truncated)).toThrow();
	expect(raw.get('dots', 'dots').getAttr('x')).toBe(true);
	raw.destroy();
	await using board = expectOk(await document('bad-tail').open());
	const before = snapshot(board);
	let changes = 0;
	board.subscribe(() => changes++);
	for (const bytes of [truncated, new Uint8Array([...state, 1])]) {
		const peer = async () =>
			Ok({
				stateVector: toBase64(Y.encodeStateVector(source)),
				update: toBase64(bytes),
			});
		expect((await pull(board, peer)).error).not.toBeNull();
		expect(snapshot(board)).toEqual(before);
	}
	expect(changes).toBe(0);
	expectOk(await pull(board, incoming(source)));
	expect(board.map('dots').get('x')).toBe(true);
	expect(changes).toBe(1);
	source.destroy();
});

test('two views share edits but never mutable values or write access after close', async () => {
	const ref = document('shared-board');
	const first = expectOk(await ref.open());
	await using second = expectOk(await ref.open());
	const a = first.map('shapes'),
		b = second.map('shapes');
	let edits = 0;
	first.subscribe(() => edits++);
	const shape = { points: [1, 2] };
	expectOk(a.set('line', shape));
	shape.points.push(3);
	for (const read of [a.get('line'), b.entries()[0]![1]]) {
		if (
			!read ||
			typeof read !== 'object' ||
			!('points' in read) ||
			!Array.isArray(read.points)
		)
			throw Error('Missing points');
		read.points.push(4);
	}
	expect(b.get('line')).toEqual({ points: [1, 2] });
	const before = snapshot(first);
	expect(a.set('line', [NaN]).error?.name).toBe('InvalidUpdate');
	expect(a.set('__proto__', 1).error?.name).toBe('InvalidUpdate');
	expect(a.set('line', { constructor: 42 }).error?.name).toBe('InvalidUpdate');
	expect(
		a.set('line', {
			get x() {
				void first.close();
				return 9;
			},
		}).error,
	).not.toBeNull();
	expectOk(await first.close());
	expect(a.delete('line').error?.name).toBe('DocumentClosed');
	expect(a.set('line', 1).error?.name).toBe('DocumentClosed');
	expect(() => a.entries()).toThrow();
	expect(() => a.get('line')).toThrow();
	expect(snapshot(second)).toEqual(before);
	expectOk(b.delete('line'));
	expect(b.entries()).toEqual([]);
	expect(edits).toBe(1);
});

test('a broken view cannot reject an edit or prevent other views from rendering', async () => {
	await using board = expectOk(await document('views').open());
	const error = Error('Canvas unavailable');
	const report = spyOn(globalThis, 'reportError').mockImplementation(() => {});
	try {
		board.subscribe(() => {
			throw error;
		});
		const dots = board.map('dots');
		let painted = false;
		board.subscribe(() => {
			painted = dots.get('x') === true;
		});
		expectOk(dots.set('x', true));
		expect(painted).toBe(true);
		expect(report).toHaveBeenCalledWith(error);
	} finally {
		report.mockRestore();
	}
});

test('map operations leave shared nodes under a custom editor’s control', async () => {
	await using board = expectOk(await document('mixed').open());
	const doc = new Y.Doc();
	doc.get('scene', 'scene').setAttr('group', new Y.Node('group'));
	expectOk(await pull(board, incoming(doc)));
	doc.destroy();
	const scene = board.map('scene');
	const before = snapshot(board);
	expect(() => scene.get('group')).toThrow();
	expect(() => scene.entries()).toThrow();
	expect(scene.set('group', null).error?.name).toBe('InvalidUpdate');
	expect(scene.delete('group').error?.name).toBe('InvalidUpdate');
	expect(snapshot(board)).toEqual(before);
});

test('offline caption edits merge within one cue and reject stale input', async () => {
	await using left = expectOk(await document('left-film').open());
	await using right = expectOk(await document('right-film').open());
	const a = left.text('cue/1'),
		b = right.text('cue/1');
	expectOk(left.map('timing').set('cue/1', [100, 2500]));
	expectOk(a.replace('', 'train'));
	expectOk(await sync(left, right));
	expectOk(a.replace('train', 'blue train'));
	expectOk(b.replace('train', 'train arrives'));
	expectOk(await sync(left, right));
	expect(a.read()).toBe('blue train arrives');
	expect(b.read()).toBe(a.read());
	expect(right.map('timing').get('cue/1')).toEqual([100, 2500]);
	const before = snapshot(left);
	expect(a.replace('blue train', 'red train').error?.name).toBe(
		'InvalidUpdate',
	);
	expect(a.replace(a.read(), '\ud800').error?.name).toBe('InvalidUpdate');
	expect(snapshot(left)).toEqual(before);
	expectOk(a.replace(a.read(), '🚂'));
	expectOk(a.replace('🚂', '🚃'));
	expectOk(await sync(left, right));
	expect(b.read()).toBe('🚃');
});

test('a caption view accepts complete editor updates and expires with its handle', async () => {
	const ref = document('film');
	const editor = expectOk(await ref.open());
	await using other = expectOk(await ref.open());
	const cue = editor.text('cue');
	const doc = new Y.Doc();
	const root = doc.get('cue', 'cue');
	root.applyDelta(root.change.insert('train'));
	const bytes = Y.encodeStateAsUpdateV2(doc);
	expect(
		(await pull(editor, incoming(doc, bytes.slice(0, -1)))).error,
	).not.toBeNull();
	expect(cue.read()).toBe('');
	expectOk(await pull(editor, incoming(doc)));
	expect(cue.read()).toBe('train');
	expectOk(cue.replace('train', 'train arrives'));
	Y.applyUpdateV2(doc, snapshot(editor));
	expect(root.toArray().join('')).toBe('train arrives');
	const closing = editor.close();
	expect(() => cue.read()).toThrow();
	expect(cue.replace('train arrives', 'oops').error?.name).toBe(
		'DocumentClosed',
	);
	expectOk(await closing);
	expect(other.text('cue').read()).toBe('train arrives');
	doc.destroy();
});

test('the plain text view cannot flatten a rich editor’s content', async () => {
	await using film = expectOk(await document('formatted').open());
	const doc = new Y.Doc();
	doc.get('bold', 'bold').insert(0, 'train', { bold: true });
	doc.get('embed', 'embed').insert(0, ['train']);
	expectOk(await pull(film, incoming(doc)));
	doc.destroy();
	const before = snapshot(film);
	for (const key of ['bold', 'embed']) {
		const cue = film.text(key);
		expect(() => cue.read()).toThrow('unformatted');
		expect(cue.replace('train', 'bus').error?.name).toBe('InvalidUpdate');
	}
	expect(snapshot(film)).toEqual(before);
});
