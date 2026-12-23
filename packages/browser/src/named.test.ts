import { expect, test } from 'bun:test';

import * as Y from '@y/y';

import { handles } from './cloud-client';
import { local, pull, sync } from './index';

const value = { fields: {}, body: 'Before connecting' };

function service() {
	const doc = new Y.Doc();
	const calls: { collection: string; update?: string }[] = [];
	const account = handles(async (url, init) => {
		if (url.endsWith('collections'))
			return Response.json([
				{ collection: 'words', kind: 'document' },
				{ collection: 'files', kind: 'records' },
				{ collection: 'books', kind: 'document' },
			]);
		const input = JSON.parse(String(init.body));
		calls.push(input);
		if (input.update) Y.applyUpdateV2(doc, Buffer.from(input.update, 'base64'));
		return Response.json({
			stateVector: Buffer.from(Y.encodeStateVector(doc)).toString('base64'),
			update: Buffer.from(
				Y.encodeStateAsUpdateV2(doc, Buffer.from(input.stateVector, 'base64')),
			).toString('base64'),
		});
	});
	return { account, calls };
}
test('a single named editor syncs offline edits and pulls without uploading', async () => {
	const doc = await local.document('offline');
	expect(doc.name).toBe('offline');
	await doc.set('one', value);
	const a = service();
	expect(await a.account.documents()).toEqual(['books', 'words']);
	expect(await local.documents()).toContain('offline');
	expect('document' in a.account).toBe(false);
	expect((await sync(doc, a.account)).error).toBeNull();
	expect((await pull(doc, a.account)).error).toBeNull();
	expect(
		a.calls.map(({ collection, update }) => [collection, !!update]),
	).toEqual([
		['offline', false],
		['offline', true],
		['offline', false],
	]);
	expect(await local.document('offline')).toBe(doc);
	expect(doc.get('one')).toEqual(value);
});
test('the caller can deliberately exchange one history with two peers', async () => {
	const doc = await local.document('changed');
	const a = service(),
		b = service();
	await doc.set('one', value);
	expect((await sync(doc, a.account)).error).toBeNull();
	expect(b.calls).toHaveLength(0);
	expect((await sync(doc, b.account)).error).toBeNull();
	const copy = await local.document('copy');
	expect((await pull(copy, b.account)).error).toBeNull();
	expect(copy.get('one')).toEqual(value);
	await doc.delete('one');
	expect((await sync(doc, b.account)).error).toBeNull();
	expect((await pull(copy, b.account)).error).toBeNull();
	expect(copy.get('one')).toBeUndefined();
	expect(a.calls).toHaveLength(2);
});
test('local names are immutable and a removed editor cannot write', async () => {
	for (const name of [
		'../bad',
		'https://example.com/notes',
		'UPPER',
		'a'.repeat(64),
		{ address: 'notes' },
	]) {
		await expect(local.document(name as string)).rejects.toThrow();
		await expect(local.removeDocument(name as string)).rejects.toThrow();
	}
	const name = 'temporary';
	const doc = await local.document(name);
	expect(Reflect.set(doc, 'name', 'other')).toBe(false);
	await doc.set('one', value);
	await local.removeDocument(name);
	expect(await local.documents()).not.toContain(name);
	await expect(doc.set('two', value)).rejects.toThrow();
	expect(() => doc.entries()).toThrow();
	expect(() => doc.node('one')).toThrow();
	expect((await local.document(name)).entries()).toEqual([]);
});

test('disconnect stops both directions even for deletion-only history', async () => {
	const doc = await local.document('deleted');
	await doc.set('one', value);
	await doc.delete('one');
	const stop = new AbortController();
	let requests = 0;
	const account = handles(async () => {
		requests++;
		return new Response(null, { status: 403 });
	}, stop.signal);
	stop.abort();
	expect((await pull(doc, account)).error?.name).toBe('Aborted');
	expect((await sync(doc, account)).error?.name).toBe('Aborted');
	expect(requests).toBe(0);
});
test('removing a document aborts its active account transfer', async () => {
	const doc = await local.document('pending');
	const started = Promise.withResolvers<AbortSignal>();
	const account = handles(async (_, init) => {
		const signal = init.signal!;
		started.resolve(signal);
		return new Promise<Response>((_, reject) =>
			signal.addEventListener('abort', () => reject(signal.reason)),
		);
	});
	const result = pull(doc, account);
	const signal = await started.promise;
	await local.removeDocument(doc.name);
	expect(signal.aborted).toBe(true);
	expect((await result).error?.name).toBe('Aborted');
});

test('a stalled transfer cannot block a second sync or apply its late reply after disconnect', async () => {
	const doc = await local.document('overlap');
	const started = Promise.withResolvers<void>();
	const reply = Promise.withResolvers<Response>();
	const stop = new AbortController();
	const slow = handles(async () => {
		started.resolve();
		return reply.promise;
	}, stop.signal);
	const first = sync(doc, slow);
	await started.promise;
	await doc.set('one', value);
	const fast = service();
	expect((await sync(doc, fast.account)).error).toBeNull();
	expect(fast.calls).toHaveLength(2);
	stop.abort();
	reply.resolve(
		Response.json({ stateVector: 'AA==', update: 'not a valid update' }),
	);
	expect((await first).error?.name).toBe('Aborted');
	expect(doc.get('one')).toEqual(value);
});
