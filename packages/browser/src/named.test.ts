import { expect, test } from 'bun:test';

import { ConnectionRequired, handles, yjsPool } from '@epicenter/core/adapter';
import * as Y from '@y/y';
import { expectOk } from 'wellcrafted/testing';

import {
	document,
	documents,
	field,
	pull,
	removeDocument,
	sync,
} from './index';

const value = 'Before connecting';

function service() {
	const doc = new Y.Doc();
	const calls: { collection: string; update?: string }[] = [];
	const account = handles(async (url, init) => {
		if (url.endsWith('collections'))
			return Response.json({
				collections: [
					{ collection: 'words', kind: 'document' },
					{ collection: 'files', kind: 'records' },
					{ collection: 'books', kind: 'document' },
				],
			});
		const input = JSON.parse(String(init.body));
		calls.push({ ...input, collection: url.split('/')[1] });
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
	const doc = expectOk(await document('offline').open());
	expect(doc.name).toBe('offline');
	expectOk(await doc.map('items').set('one', value));
	const a = service();
	expect(expectOk(await a.account.documents())).toEqual(['books', 'words']);
	expect(expectOk(await documents())).toContain('offline');
	const endpoint = a.account.document('offline');
	expect('records' in endpoint).toBe(false);
	expect('removeDocument' in endpoint).toBe(false);
	expect((await sync(doc, a.account.document('other'))).error?.name).toBe(
		'DestinationMismatch',
	);
	expect(a.calls).toHaveLength(0);
	expect((await sync(doc, endpoint)).error).toBeNull();
	expect((await pull(doc, a.account)).error).toBeNull();
	expect(
		a.calls.map(({ collection, update }) => [collection, !!update]),
	).toEqual([
		['offline', false],
		['offline', true],
		['offline', false],
	]);
	expect(expectOk(await document('offline').open())).not.toBe(doc);
	expect(doc.map('items').get('one')).toEqual(value);
});
test('the caller can deliberately exchange one history with two peers', async () => {
	const doc = expectOk(await document('changed').open());
	const a = service(),
		b = service();
	expectOk(await doc.map('items').set('one', value));
	expect((await sync(doc, a.account)).error).toBeNull();
	expect(b.calls).toHaveLength(0);
	expect((await sync(doc, b.account)).error).toBeNull();
	const copy = expectOk(await document('copy').open());
	expect((await pull(copy, b.account)).error).toBeNull();
	expect(copy.map('items').get('one')).toEqual(value);
	expectOk(await doc.map('items').delete('one'));
	expect((await sync(doc, b.account)).error).toBeNull();
	expect((await pull(copy, b.account)).error).toBeNull();
	expect(copy.map('items').get('one')).toBeUndefined();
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
		expect((await document(name as string).open()).error).not.toBeNull();
		expect((await removeDocument(name as string)).error).not.toBeNull();
	}
	const name = 'temporary';
	const doc = expectOk(await document(name).open());
	expect(Reflect.set(doc, 'name', 'other')).toBe(false);
	expectOk(await doc.map('items').set('one', value));
	// @ts-expect-error A stale request must never erase a different store.
	expect((await removeDocument(name, 'markdown')).error?.name).toBe(
		'RemovalFailed',
	);
	expect(doc.map('items').get('one')).toBe(value);
	expectOk(await removeDocument(name));
	expect(expectOk(await documents())).not.toContain(name);
	expect(() => doc.map('items')).toThrow();
	expect(() => doc.map('items').entries()).toThrow();
	expect(() => doc.map('items').get('one')).toThrow();
	expect(
		expectOk(await document(name).open())
			.map('items')
			.entries(),
	).toEqual([]);
});

test('disconnect stops both directions even for deletion-only history', async () => {
	const doc = expectOk(await document('deleted').open());
	expectOk(await doc.map('items').set('one', value));
	expectOk(await doc.map('items').delete('one'));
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
	const doc = expectOk(await document('pending').open());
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
	expectOk(await removeDocument(doc.name));
	expect(signal.aborted).toBe(true);
	expect((await result).error?.name).toBe('Aborted');
});

test('a stalled transfer cannot block a second sync or apply its late reply after disconnect', async () => {
	const doc = expectOk(await document('overlap').open());
	const started = Promise.withResolvers<void>();
	const reply = Promise.withResolvers<Response>();
	const stop = new AbortController();
	const slow = handles(async () => {
		started.resolve();
		return reply.promise;
	}, stop.signal);
	const first = sync(doc, slow);
	await started.promise;
	expectOk(await doc.map('items').set('one', value));
	const fast = service();
	expect((await sync(doc, fast.account)).error).toBeNull();
	expect(fast.calls).toHaveLength(2);
	stop.abort();
	reply.resolve(
		Response.json({ stateVector: 'AA==', update: 'not a valid update' }),
	);
	expect((await first).error?.name).toBe('Aborted');
	expect(doc.map('items').get('one')).toEqual(value);
});

test('Markdown distinguishes missing files, conflicts and failed reads', async () => {
	const notes = handles(async (_, init) =>
		init.method === 'GET'
			? Response.json({ error: { code: 'NotFound' } }, { status: 404 })
			: Response.json(
					{ error: { code: 'conflict', current: 'New draft' } },
					{ status: 409 },
				),
	).records('notes');
	expect(expectOk(await notes.get('a'))).toBeNull();
	expect(
		(
			await notes.write('a', {
				base: null,
				next: { fields: {}, body: 'Old draft' },
			})
		).error,
	).toMatchObject({
		name: 'Conflict',
		current: { fields: {}, body: 'New draft' },
	});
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
	const here = document('cold-left'),
		there = document('cold-right');
	expect(expectOk(await documents())).not.toContain(here.name);
	{
		await using first = expectOk(await here.open());
		expectOk(first.map('items').set('a', value));
		expectOk(await first.whenSaved());
	}
	expectOk(await sync(here, there));
	const left = expectOk(await here.open());
	const leftValues = left.map('items');
	const right = expectOk(await there.open());
	expect(right.map('items').get('a')).toEqual(value);
	const another = expectOk(await here.open());
	let calls = 0;
	left.subscribe(() => calls++);
	expectOk(await left.close());
	expectOk(await left.close());
	expect(leftValues.set('bad', value).error?.name).toBe('DocumentClosed');
	expectOk(another.map('items').set('a', 'Changed'));
	expect(calls).toBe(0);
	expectOk(await sync(here, there));
	expect(right.map('items').get('a')).toBe('Changed');
	expectOk(right.map('items').delete('a'));
	expectOk(await right.close());
	expectOk(await pull(here, there));
	expect(another.map('items').get('a')).toBeUndefined();
	expectOk(await another.close());
	await using reopened = expectOk(await here.open());
	expect(reopened.map('items').entries()).toEqual([]);
});

test('invalid references fail before contacting a peer', async () => {
	let called = false;
	const answer = await pull(document('../bad'), async () => {
		called = true;
		throw Error('Unexpected request');
	});
	expect(answer.error?.name).toBe('InvalidDocumentName');
	expect(called).toBe(false);
});

test('close revokes one owner immediately and drains once before releasing the last', async () => {
	const save = Promise.withResolvers<void>();
	let released = 0;
	const ref = yjsPool(async () => ({
		doc: new Y.Doc(),
		storageFailed: false,
		committed: () => save.promise,
		close() {
			released++;
		},
	})).document('testing');
	const a = expectOk(await ref.open());
	const b = expectOk(await ref.open());
	let updates = 0;
	const notify = () => {
		updates++;
	};
	a.subscribe(notify);
	b.subscribe(notify);
	const closing = a.close();
	expect(a.close()).toBe(closing);
	expect(() => a.map('items').entries()).toThrow();
	expectOk(b.map('items').set('one', value));
	expect(updates).toBe(1);
	const last = b.close();
	await Promise.resolve();
	expect(released).toBe(0);
	save.resolve();
	expectOk(await closing);
	expectOk(await last);
	expect(released).toBe(1);
});

test('await using reports failed persistence after releasing the store', async () => {
	let released = false;
	const ref = yjsPool(async () => ({
		doc: new Y.Doc(),
		storageFailed: false,
		async committed() {
			throw Error('aborted');
		},
		close() {
			released = true;
		},
	})).document('testing');
	async function script() {
		await using handle = expectOk(await ref.open());
		expectOk(handle.map('items').set('one', value));
	}
	const failure = await script().catch((error) => error);
	expect(failure?.name).toBe('StorageFailed');
	expect(released).toBe(true);
});

test('online keys are independent of Markdown filename rules', async () => {
	const sent: string[] = [];
	const presets = handles(async (path, init) => {
		sent.push(path);
		return init.method === 'GET'
			? path.endsWith('.palette')
				? Response.json({ key: '.palette', source: 'blue' })
				: Response.json({ error: { code: 'NotFound' } }, { status: 404 })
			: Response.json({ ok: true });
	}).records('presets');
	expect(expectOk(await presets.get('.palette'))).toEqual({
		fields: {},
		body: 'blue',
	});
	for (const key of ['Ink', 'ink', 'color?#'])
		expectOk(
			await presets.write(key, {
				base: null,
				next: { fields: {}, body: 'blue' },
			}),
		);
	for (const key of [
		'.',
		'..',
		'../a',
		'a/b',
		'a\\b',
		'\u0000',
		'猫'.repeat(81),
	])
		expect((await presets.get(key)).error).not.toBeNull();
	expect(sent).toEqual([
		'records/presets/.palette',
		'records/presets/Ink',
		'records/presets/Ink',

		'records/presets/ink',
		'records/presets/ink',

		'records/presets/color%3F%23',
		'records/presets/color%3F%23',
	]);
});

test('records discard partial pages on cycles, revocation or disconnect', async () => {
	for (const [reason, expected] of [
		['cycle', 'ReadFailed'],
		['denied', 'AccessDenied'],
		['expired', 'NeedsConnection'],
		['revoked', 'NeedsConnection'],
		['disconnect', 'ReadFailed'],
	]) {
		const controller = new AbortController();
		let requests = 0;
		const client = handles(async () => {
			requests++;
			if (requests === 2 && reason === 'expired')
				throw new ConnectionRequired();
			if (requests === 2 && reason === 'revoked')
				return new Response(null, { status: 401 });
			if (requests === 2 && reason === 'denied')
				return new Response(null, { status: 403 });
			if (requests === 2 && reason === 'disconnect') controller.abort();
			if (requests > 3) throw Error('Unexpected page');
			return Response.json({
				records: [{ key: 'a', source: 'value' }],
				nextCursor: requests === 2 ? 'b' : 'a',
			});
		}, controller.signal).records('notes');
		const result = await client.entries();
		expect(result.error?.name).toBe(expected);
		expect(result.data).toBeNull();
		expect(requests).toBe(reason === 'cycle' ? 3 : 2);
	}
});

test('untrusted missing and write responses never authorize a retry', async () => {
	const row = handles(async () => new Response(null, { status: 404 })).records(
		'notes',
	);
	expect((await row.get('a')).error?.name).toBe('ReadFailed');
	for (const response of [
		new Response(null, { status: 204 }),
		Response.json({ error: { code: 'conflict' } }, { status: 409 }),
		Response.json({ ok: false, current: null }),
		Response.json({ ok: true }, { status: 202 }),
	]) {
		const notes = handles(async (_, init) =>
			init.method === 'GET'
				? Response.json({ error: { code: 'NotFound' } }, { status: 404 })
				: response,
		).records('notes');
		expect(
			(
				await notes.write('a', {
					base: null,
					next: { fields: {}, body: 'value' },
				})
			).error?.name,
		).toBe('Unconfirmed');
	}
});

test('structured bases protect older text, including edits racing the final HTTP write', async () => {
	let source = '---\r\ntitle:   "Tea"\r\n---\r\nWarm';
	let puts = 0;
	const recipes = handles(async (_, init) => {
		if (init.method === 'GET') return Response.json({ key: 'tea', source });
		const sent = JSON.parse(String(init.body));
		if (sent.base !== source) return new Response(null, { status: 400 });
		puts++;
		if (puts === 2) {
			source = '---\ntitle: "Coffee"\n---\nNew';
			return Response.json(
				{ error: { code: 'conflict', current: source } },
				{ status: 409 },
			);
		}
		source = sent.next;
		return Response.json({ ok: true });
	}).records('recipes', { title: field.text() });
	const base = expectOk(await recipes.get('tea'));
	if (!base) throw Error('Missing recipe');
	expect(Object.keys(base).sort()).toEqual(['body', 'fields']);
	const next = { fields: { ...base.fields, title: 'Chai' }, body: base.body };
	expectOk(await recipes.write('tea', { base, next }));
	expect(source).toBe('---\ntitle: "Chai"\n---\nWarm');
	expect(
		(await recipes.write('tea', { base, next: null })).error,
	).toMatchObject({ name: 'Conflict', current: next });
	expect(puts).toBe(1);
	expect(
		(await recipes.write('tea', { base: next, next: base })).error,
	).toMatchObject({
		name: 'Conflict',
		current: { fields: { title: 'Coffee' }, body: 'New' },
	});
	expect(puts).toBe(2);
});

test('typed records check reads, complete lists, both write values and racing conflicts', async () => {
	let calls = 0;
	const invalid = '---\ntitle: ""\n---\n';
	const account = handles(async (url, init) => {
		calls++;
		if (init.method !== 'GET')
			return Response.json(
				{ error: { code: 'conflict', current: invalid } },
				{ status: 409 },
			);
		const row = { key: 'tea', source: '---\ntitle: "Tea"\nextra: 3\n---\n' };
		if (url.endsWith('/tea')) return Response.json(row);
		const bad = { key: 'bad', source: invalid };
		if (url.endsWith('/bad')) return Response.json(bad);
		return Response.json({ records: [row, bad], nextCursor: null });
	});
	const recipes = account.records('recipes', {
		title: field.text({ minLength: 1 }),
	});
	const bad = { fields: { title: '' }, body: '' };
	expect(
		(await recipes.write('tea', { base: bad, next: null })).error?.name,
	).toBe('InvalidWrite');
	expect(
		(await recipes.write('tea', { base: null, next: bad })).error?.name,
	).toBe('InvalidWrite');
	expect(calls).toBe(0);
	expect((await recipes.get('bad')).error?.name).toBe('InvalidRecord');
	expect((await recipes.entries()).error).toMatchObject({
		name: 'InvalidRecord',
		key: 'bad',
	});
	expect(expectOk(await account.records('recipes').get('bad'))).toEqual(bad);
	const base = expectOk(await recipes.get('tea'));
	expect(base?.fields).toEqual({ title: 'Tea', extra: 3 });
	expect((await recipes.write('tea', { base, next: null })).error?.name).toBe(
		'InvalidRecord',
	);
	expect(() => account.records('recipes', { 'bad key': field.text() })).toThrow(
		'Invalid field name',
	);
});

test('Cloud removal resets only the named remote copy and reports repeated removal', async () => {
	const localCopy = expectOk(await document('cloud-removal').open());
	expectOk(localCopy.collection('notes').set('one', { title: 'Local' }));
	const calls: string[] = [];
	const controller = new AbortController();
	const cloud = handles(async (path, init) => {
		calls.push(init.method + ' ' + path);
		expect(init.body).toBeUndefined();
		expect(init.redirect).toBe('error');
		return Response.json({ deleted: calls.length === 1, generation: 2 });
	}, controller.signal);
	expect((await cloud.removeDocument('../other')).error?.name).toBe(
		'InvalidDocumentName',
	);
	expect(expectOk(await cloud.removeDocument(localCopy.name))).toEqual({
		deleted: true,
		generation: 2,
	});
	expect(expectOk(await cloud.removeDocument(localCopy.name))).toEqual({
		deleted: false,
		generation: 2,
	});
	controller.abort();
	expect((await cloud.removeDocument(localCopy.name)).error?.name).toBe(
		'Aborted',
	);
	expect(calls).toEqual(Array(2).fill('DELETE documents/cloud-removal'));
	expect(localCopy.collection('notes').get('one')?.fields.title).toBe('Local');
	expectOk(await localCopy.close());
});

test('a malformed or lost deletion reply is unconfirmed and never retried', async () => {
	for (const reply of [
		Response.json({ deleted: true, generation: 0 }),
		Response.json({ deleted: true, generation: 2.5 }),
		Response.json({ deleted: 1, generation: 2 }),
		Response.json({ deleted: true, generation: 2 }, { status: 202 }),
		new Response(null, { status: 204 }),
		new Response('bad'),
		null,
	]) {
		let calls = 0;
		const cloud = handles(async () => {
			calls++;
			if (!reply) throw Error('Offline');
			return reply;
		});
		expect((await cloud.removeDocument('board')).error?.name).toBe(
			'Unconfirmed',
		);
		expect(calls).toBe(1);
	}
	const denied = handles(async () => new Response(null, { status: 403 }));
	expect((await denied.removeDocument('board')).error?.name).toBe(
		'AccessDenied',
	);
});

test('a paused connection never reports local edits as unconfirmed or replays a request', async () => {
	let calls = 0;
	const account = handles(async () => {
		calls++;
		throw new ConnectionRequired();
	});
	const doc = expectOk(await document('paused').open());
	expectOk(await doc.map('items').set('one', value));
	const notes = account.records('notes');
	for (const result of [
		await notes.write('note', {
			base: null,
			next: { fields: {}, body: 'draft' },
		}),
		await notes.get('note'),
		await account.documents(),
		await account.changes(),
		await account.removeDocument('paused'),
		await pull(doc, account),
		await sync(doc, account),
	])
		expect(result.error?.name).toBe('NeedsConnection');
	expect(calls).toBe(7);
	expect(doc.map('items').get('one')).toBe(value);
	expectOk(await doc.close());
});
