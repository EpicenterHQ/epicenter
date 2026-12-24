import { expect, spyOn, test } from 'bun:test';

import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { Err, Ok } from 'wellcrafted/result';
import { expectOk } from 'wellcrafted/testing';

import { handles } from './cloud-client';
import { documentHandle, insertBatch } from './document';
import { local, pull, sync } from './index';
import { follow } from './sync';

function replica() {
	const doc = new Y.Doc();
	const values = documentHandle('fixture', { doc, storageFailed: false });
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
	const a = expectOk(await local.markdown('once').open());
	const b = replica();
	expectOk(await a.set('left', value));
	expectOk(await b.values.set('right', value));
	expect((await sync(a, b.exchange)).error).toBeNull();
	expect(b.calls).toEqual([false, true]);
	expect(a.entries()).toEqual(b.values.entries());
	expectOk(await a.delete('right'));
	expectOk(await b.values.set('left', { body: 'Second' }));
	expect(b.values.get('right')).toEqual(value);
	expect((await sync(a, b.exchange)).error).toBeNull();
	expect(b.values.get('right')).toBeUndefined();
	expect(a.get('left')?.body).toBe('Second');
});

test('a failed push can be retried after the peer committed it', async () => {
	const a = replica().values;
	const b = replica();
	expectOk(await a.set('key', value));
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
	expect(b.values.entries()).toEqual([['key', value]]);
});

test('Studio uses incremental sync with Cloud batch checks on the same replica', async () => {
	const studio = documentHandle('fixture', {
		doc: new Y.Doc(),
		storageFailed: false,
	});
	const peer = replica();
	expectOk(await insertBatch(studio, [['key', value]]));
	expect((await sync(studio, peer.exchange)).error).toBeNull();
	expect(peer.values.entries()).toEqual([['key', value]]);
	expect(studio.encodedSize()).toBeGreaterThan(0);
	expect(
		(
			await insertBatch(studio, [
				['large', { fields: {}, body: 'x'.repeat(4194304) }],
			])
		).error?.message,
	).toContain('4 MiB');
	expect(studio.get('large')).toBeUndefined();
});

test('local to local sync sends deletions and does not keep following', async () => {
	const a = expectOk(await local.markdown('one').open()),
		b = expectOk(await local.markdown('two').open());
	expectOk(await a.set('a', value));
	expectOk(await b.set('b', value));
	expect((await sync(a, b)).error).toBeNull();
	expect(a.entries()).toEqual(b.entries());
	expectOk(await a.delete('a'));
	expect(b.get('a')).toEqual(value);
	expect((await sync(b, a)).error).toBeNull();
	expect(b.get('a')).toBeUndefined();
});

test('incomplete acknowledgements fail instead of claiming success', async () => {
	const a = replica();
	expectOk(await a.values.set('a', value));
	const b = replica();
	expect(
		(await sync(a.values, ({ stateVector }) => b.exchange({ stateVector })))
			.error?.message,
	).toContain('acknowledge');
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
				if (b.calls.length === 2) expectOk(await a.set('another', value));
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
		expect(b.values.get('another')).toEqual(value);
	} finally {
		stop();
	}
	expectOk(await a.delete('another'));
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
		({ error }) => {
			if (error) throw error;
			if (b.calls.length === 2) ready.resolve();
			else sent.resolve();
		},
	);
	try {
		await ready.promise;
		expectOk(await b.values.set('remote', value));
		push({ update: toBase64(Y.encodeStateAsUpdateV2(b.doc)) });
		expect(a.get('remote')).toEqual(value);
		stopped.resolve();
		await Bun.sleep(0);
		expect(b.calls).toHaveLength(2);
		expectOk(await a.delete('remote'));
		await sent.promise;
		expect(b.values.entries()).toEqual([]);
	} finally {
		stop();
	}
});

test('stop aborts requests and ignores late stream and exchange replies', async () => {
	const a = replica().values;
	const b = replica();
	expectOk(await b.values.set('late', value));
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
	expectOk(await a.set('private', value));
	expectOk(await b.values.set('remote', value));
	expect((await pull(a, b.exchange)).error).toBeNull();
	expect(b.calls).toEqual([false]);
	expect(b.values.get('private')).toBeUndefined();
	expect(a.get('private')).toEqual(value);
	expect(a.get('remote')).toEqual(value);
});

test('a malformed reply cannot modify the local editor', async () => {
	const a = replica(),
		b = replica();
	expectOk(await b.values.set('new', value));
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
	expect(a.values.entries()).toEqual([]);
});

test('follow re-probes a restored peer before reporting the pending edit saved', async () => {
	const a = replica();
	let b = replica();
	expectOk(await a.values.set('old', value));
	const ready = Promise.withResolvers<void>();
	const saved = Promise.withResolvers<void>();
	let first = true;
	const stop = follow(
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
		expectOk(await independent.values.set('other', value));
		Y.applyUpdateV2(a.doc, Y.encodeStateAsUpdateV2(independent.doc));
		await saved.promise;
		expect(b.calls).toEqual([true, false, true]);
		expect(b.values.entries()).toEqual(a.values.entries());
	} finally {
		stop();
	}
});
test('custom errors keep their metadata through one-shot and continuous exchange', async () => {
	const { values } = replica();
	const error = { name: 'Paused', message: 'Wait', retryAfter: 10 };
	const exchange = async () => Err(error);
	expect((await sync(values, exchange)).error).toBe(error);
	const reported = Promise.withResolvers<unknown>();
	const stop = follow(values, { sync: exchange }, (result) =>
		reported.resolve(result.error),
	);
	try {
		expect(await reported.promise).toBe(error);
	} finally {
		stop();
	}
});

test('a peer reporting an error named Unacknowledged does not trigger a retry', async () => {
	const a = replica();
	const b = replica();
	const ready = Promise.withResolvers<void>();
	const failed = Promise.withResolvers<{ message: string }>();
	let attempts = 0;
	const stop = follow(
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
		expectOk(await a.values.set('new', value));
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
	const handle = documentHandle('snapshot', {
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
	const write = handle.set('later', value);
	pending.resolve();
	expectOk(await result);
	expectOk(await write);
	expect(sink.values.get('later')).toBeUndefined();
	expectOk(await sync(handle, sink.exchange));
	expect(sink.values.get('later')).toEqual(value);
});

test('drawing boards reject incomplete edits and leave same-name Markdown alone', async () => {
	const ref = local.document('drawing');
	await using board = expectOk(await ref.open());
	await using notes = expectOk(await local.markdown('drawing').open());
	expectOk(notes.set('notes', value));
	const drawing = new Y.Doc();
	const shapes = drawing.get('shapes', 'shapes');
	shapes.setAttr('A', [1, 2]);
	const clock = Y.encodeStateVector(drawing);
	shapes.setAttr('a', [3, 4]);
	const tail = Y.encodeStateAsUpdateV2(drawing, clock);
	const empty = board.state();
	expect(board.apply(tail).error?.name).toBe('InvalidUpdate');
	expect(board.apply(new Uint8Array([1])).error?.name).toBe('InvalidUpdate');
	expect(board.state()).toEqual(empty);
	expectOk(board.apply(Y.encodeStateAsUpdateV2(drawing)));
	expect((await sync(board, notes)).error).not.toBeNull();
	expect((await pull(notes, board)).error).not.toBeNull();
	expect(notes.get('notes')).toEqual(value);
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
	expect(board.apply(tail).error?.name).toBe('DocumentClosed');
	expect(() => board.state()).toThrow();
	expectOk(await local.removeDocument('drawing'));
	expect(notes.get('notes')).toEqual(value);
	drawing.destroy();
	other.doc.destroy();
});

test('a second editor can render incremental peer updates and unsubscribe safely', async () => {
	await using board = expectOk(await local.document('preview').open());
	await using source = expectOk(await local.document('source-board').open());
	const scene = new Y.Doc();
	const preview = Y.createDocFromUpdateV2(board.state());
	board.subscribe((bytes) => bytes.fill(0));
	const off = board.subscribe((bytes) => Y.applyUpdateV2(preview, bytes));
	const dots = scene.get('dots', 'dots');
	dots.setAttr('one', 1);
	expectOk(source.apply(Y.encodeStateAsUpdateV2(scene)));
	expectOk(await pull(board, source));
	expect(preview.get('dots', 'dots').getAttr('one')).toBe(1);
	dots.deleteAttr('one');
	expectOk(source.apply(Y.encodeStateAsUpdateV2(scene)));
	expectOk(await pull(board, source));
	expect(preview.get('dots', 'dots').getAttr('one')).toBeUndefined();
	off();
	dots.setAttr('two', 2);
	expectOk(board.apply(Y.encodeStateAsUpdateV2(scene)));
	expect(preview.get('dots', 'dots').getAttr('two')).toBeUndefined();
	preview.destroy();
	scene.destroy();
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
	await using board = expectOk(await local.document('bad-tail').open());
	const before = board.state();
	let changes = 0;
	board.subscribe(() => changes++);
	for (const bytes of [truncated, new Uint8Array([...state, 1])]) {
		expect(board.apply(bytes).error?.name).toBe('InvalidUpdate');
		const peer = async () =>
			Ok({
				stateVector: toBase64(Y.encodeStateVector(source)),
				update: toBase64(bytes),
			});
		expect((await pull(board, peer)).error).not.toBeNull();
		expect(board.state()).toEqual(before);
	}
	expect(changes).toBe(0);
	expectOk(board.apply(state));
	expect(board.map('dots').get('x')).toBe(true);
	expect(changes).toBe(1);
	source.destroy();
});

test('two views share edits but never mutable values or write access after close', async () => {
	const ref = local.document('shared-board');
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
	const before = first.state();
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
	expect(second.state()).toEqual(before);
	expectOk(b.delete('line'));
	expect(b.entries()).toEqual([]);
	expect(edits).toBe(1);
});

test('a broken view cannot reject an edit or prevent other views from rendering', async () => {
	await using board = expectOk(await local.document('views').open());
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
	await using board = expectOk(await local.document('mixed').open());
	const doc = new Y.Doc();
	doc.get('scene', 'scene').setAttr('group', new Y.Node('group'));
	expectOk(board.apply(Y.encodeStateAsUpdateV2(doc)));
	doc.destroy();
	const scene = board.map('scene');
	const before = board.state();
	expect(() => scene.get('group')).toThrow();
	expect(() => scene.entries()).toThrow();
	expect(scene.set('group', null).error?.name).toBe('InvalidUpdate');
	expect(scene.delete('group').error?.name).toBe('InvalidUpdate');
	expect(board.state()).toEqual(before);
});

test('offline caption edits merge within one cue and reject stale input', async () => {
	await using left = expectOk(await local.document('left-film').open());
	await using right = expectOk(await local.document('right-film').open());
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
	const before = left.state();
	expect(a.replace('blue train', 'red train').error?.name).toBe(
		'InvalidUpdate',
	);
	expect(a.replace(a.read(), '\ud800').error?.name).toBe('InvalidUpdate');
	expect(left.state()).toEqual(before);
	expectOk(a.replace(a.read(), '🚂'));
	expectOk(a.replace('🚂', '🚃'));
	expectOk(await sync(left, right));
	expect(b.read()).toBe('🚃');
});

test('a caption view accepts complete editor updates and expires with its handle', async () => {
	const ref = local.document('film');
	const editor = expectOk(await ref.open());
	await using other = expectOk(await ref.open());
	const cue = editor.text('cue');
	const doc = new Y.Doc();
	const root = doc.get('cue', 'cue');
	root.applyDelta(root.change.insert('train'));
	const bytes = Y.encodeStateAsUpdateV2(doc);
	expect(editor.apply(bytes.slice(0, -1)).error?.name).toBe('InvalidUpdate');
	expect(cue.read()).toBe('');
	expectOk(editor.apply(bytes));
	expect(cue.read()).toBe('train');
	expectOk(cue.replace('train', 'train arrives'));
	Y.applyUpdateV2(doc, editor.state());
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
	await using film = expectOk(await local.document('formatted').open());
	const doc = new Y.Doc();
	doc.get('bold', 'bold').insert(0, 'train', { bold: true });
	doc.get('embed', 'embed').insert(0, ['train']);
	expectOk(film.apply(Y.encodeStateAsUpdateV2(doc)));
	doc.destroy();
	const before = film.state();
	for (const key of ['bold', 'embed']) {
		const cue = film.text(key);
		expect(() => cue.read()).toThrow('unformatted');
		expect(cue.replace('train', 'bus').error?.name).toBe('InvalidUpdate');
	}
	expect(film.state()).toEqual(before);
});
