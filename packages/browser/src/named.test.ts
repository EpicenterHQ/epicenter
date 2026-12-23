import { expect, test } from 'bun:test';

import * as Y from '@y/y';
import { expectOk } from 'wellcrafted/testing';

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
	const doc = expectOk(await local.document('offline').open());
	expect(doc.name).toBe('offline');
	expectOk(await doc.set('one', value));
	const a = service();
	expect(expectOk(await a.account.documents())).toEqual(['books', 'words']);
	expect(expectOk(await local.documents())).toContain('offline');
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
	expect(expectOk(await local.document('offline').open())).not.toBe(doc);
	expect(doc.get('one')).toEqual(value);
});
test('the caller can deliberately exchange one history with two peers', async () => {
	const doc = expectOk(await local.document('changed').open());
	const a = service(),
		b = service();
	expectOk(await doc.set('one', value));
	expect((await sync(doc, a.account)).error).toBeNull();
	expect(b.calls).toHaveLength(0);
	expect((await sync(doc, b.account)).error).toBeNull();
	const copy = expectOk(await local.document('copy').open());
	expect((await pull(copy, b.account)).error).toBeNull();
	expect(copy.get('one')).toEqual(value);
	expectOk(await doc.delete('one'));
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
		expect((await local.document(name as string).open()).error).not.toBeNull();
		expect((await local.removeDocument(name as string)).error).not.toBeNull();
	}
	const name = 'temporary';
	const doc = expectOk(await local.document(name).open());
	expect(Reflect.set(doc, 'name', 'other')).toBe(false);
	expectOk(await doc.set('one', value));
	expectOk(await local.removeDocument(name));
	expect(expectOk(await local.documents())).not.toContain(name);
	expect((await doc.set('two', value)).error).not.toBeNull();
	expect(() => doc.entries()).toThrow();
	expect(() => doc.node('one')).toThrow();
	expect(expectOk(await local.document(name).open()).entries()).toEqual([]);
});

test('disconnect stops both directions even for deletion-only history', async () => {
	const doc = expectOk(await local.document('deleted').open());
	expectOk(await doc.set('one', value));
	expectOk(await doc.delete('one'));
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
	const doc = expectOk(await local.document('pending').open());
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
	expectOk(await local.removeDocument(doc.name));
	expect(signal.aborted).toBe(true);
	expect((await result).error?.name).toBe('Aborted');
});

test('a stalled transfer cannot block a second sync or apply its late reply after disconnect', async () => {
	const doc = expectOk(await local.document('overlap').open());
	const started = Promise.withResolvers<void>();
	const reply = Promise.withResolvers<Response>();
	const stop = new AbortController();
	const slow = handles(async () => {
		started.resolve();
		return reply.promise;
	}, stop.signal);
	const first = sync(doc, slow);
	await started.promise;
	expectOk(await doc.set('one', value));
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

test('Markdown distinguishes missing files, conflicts and failed reads', async () => {
	const notes = handles(async (url) =>
		url.endsWith('get')
			? Response.json({ missing: true }, { status: 404 })
			: Response.json({ ok: false, current: 'New draft' }, { status: 409 }),
	).records('notes');
	expect(expectOk(await notes.get('a'))).toBeNull();
	expect(
		(await notes.write('a', { base: null, next: 'Old draft' })).error,
	).toMatchObject({ name: 'Conflict', current: 'New draft' });
	const offline = handles(async () => {
		throw Error('Offline');
	});
	expect((await offline.records('notes').get('a')).error?.name).toBe(
		'ReadFailed',
	);
	expect((await offline.records('../').get('a')).error?.name).toBe(
		'InvalidDocumentName',
	);
});

test('references exchange with no app handles, share live changes and release independently', async () => {
	const here = local.document('cold-left'),
		there = local.document('cold-right');
	expect(expectOk(await local.documents())).not.toContain(here.name);
	{
		using first = expectOk(await here.open());
		expectOk(first.set('a', value));
		expectOk(await first.whenSaved());
	}
	expectOk(await sync(here, there));
	const left = expectOk(await here.open());
	const right = expectOk(await there.open());
	expect(right.get('a')).toEqual(value);
	const another = expectOk(await here.open());
	let calls = 0;
	left.subscribe(() => calls++);
	left.close();
	left.close();
	expect(left.set('bad', value).error?.name).toBe('StorageFailed');
	expectOk(another.set('a', { body: 'Changed' }));
	expect(calls).toBe(0);
	expectOk(await sync(here, there));
	expect(right.get('a')?.body).toBe('Changed');
	expectOk(right.delete('a'));
	right.close();
	expectOk(await pull(here, there));
	expect(another.get('a')).toBeUndefined();
	another.close();
	using reopened = expectOk(await here.open());
	expect(reopened.entries()).toEqual([]);
});

test('invalid references fail before contacting a peer', async () => {
	let called = false;
	const answer = await pull(local.document('../bad'), async () => {
		called = true;
		throw Error('Unexpected request');
	});
	expect(answer.error?.name).toBe('InvalidDocumentName');
	expect(called).toBe(false);
});
