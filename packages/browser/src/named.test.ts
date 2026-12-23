import { expect, test } from 'bun:test';

import * as Y from '@y/y';

import { handles } from './cloud-client';
import { local, pull, sync } from './index';

const value = { fields: {}, body: 'Before connecting' };

function service(id: string) {
	const doc = new Y.Doc();
	const calls: { collection: string; update?: string }[] = [];
	const account = handles(id, async (url, init) => {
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
test('a single named editor survives approval, retries and pull without uploading', async () => {
	const doc = await local.document('offline');
	expect(doc.name).toBe('offline');
	await doc.set('one', value);
	const a = service('first');
	expect(await a.account.documents()).toEqual(['books', 'words']);
	expect(await local.documents()).toContain('offline');
	expect('document' in a.account).toBe(false);
	const refused = await sync(doc, a.account).catch((e) => e);
	expect(refused.name).toBe('ConfirmationRequired');
	expect(a.calls).toHaveLength(0);
	await refused.approve();
	await expect(refused.approve()).rejects.toThrow();
	await sync(doc, a.account);
	await pull(doc, a.account);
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
test('a changed account must be approved even after deleting every visible row', async () => {
	const doc = await local.document('changed');
	const a = service('first'),
		b = service('second'),
		c = service('third');
	await pull(doc, a.account);
	await doc.set('one', value);
	await doc.delete('one');
	const stale = await pull(doc, b.account).catch((e) => e);
	const approved = await sync(doc, c.account).catch((e) => e);
	expect(b.calls).toHaveLength(0);
	expect(c.calls).toHaveLength(0);
	await approved.approve();
	await expect(stale.approve()).rejects.toThrow();
	await sync(doc, c.account);
	await expect(pull(doc, a.account)).rejects.toMatchObject({
		name: 'ConfirmationRequired',
	});
	expect(a.calls).toHaveLength(1);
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

test('first use with only deletions still requires approval and a disconnect cancels the choice', async () => {
	const doc = await local.document('deleted');
	await doc.set('one', value);
	await doc.delete('one');
	const stop = new AbortController();
	let requests = 0;
	const account = handles(
		'account',
		async () => {
			requests++;
			return new Response(null, { status: 403 });
		},
		stop.signal,
	);
	const choice = await pull(doc, account).catch((error) => error);
	expect(choice.name).toBe('ConfirmationRequired');
	stop.abort();
	await expect(choice.approve()).rejects.toThrow();
	await expect(sync(doc, account)).rejects.toThrow();
	expect(requests).toBe(0);
});
test('removing a document aborts its active account transfer', async () => {
	const doc = await local.document('pending');
	const started = Promise.withResolvers<AbortSignal>();
	const account = handles('account', async (_, init) => {
		const signal = init.signal!;
		started.resolve(signal);
		return new Promise<Response>((_, reject) =>
			signal.addEventListener('abort', () => reject(signal.reason)),
		);
	});
	const result = pull(doc, account).catch((error) => error);
	const signal = await started.promise;
	await local.removeDocument(doc.name);
	expect(signal.aborted).toBe(true);
	expect((await result).name).toBe('AbortError');
});
