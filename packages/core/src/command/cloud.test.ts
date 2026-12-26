import { expect, test } from 'bun:test';

import { unwrap } from 'wellcrafted/result';

import { cloudCommand, openHostedGrant } from './cloud.js';

test('invalid hosted targets never read credentials or run commands', async () => {
	const unexpected = () => {
		throw Error('Unexpected grant access');
	};
	const host = {
		origin: 'https://example.org',
		secrets: { get: unexpected, set: unexpected, delete: unexpected },
	};
	const dest = ['--account', account, '--origin', origin];
	for (const args of [
		['--account'],
		['--account', '../other', '--origin', origin],
		[...dest, 'serve'],
		[...dest, '--url', 'https://other.example'],
		[...dest, '--port', '8000'],
		[...dest, 'build'],
		['login', '--origin', origin, '--access', 'all'],
		['login', '--origin'],
		['login', '--origin', 'https://tasks.example/path'],
		['login', '--origin', 'http://tasks.example'],
		['login', '--origin', 'https://user@tasks.example'],
		['logout', ...dest, 'other'],
	]) {
		const { error } = await cloudCommand(args, host);
		expect(error?.name).toBe('NotStarted');
	}
});

test('a missing or expired grant cannot fall back to the local home', async () => {
	for (const value of [null, JSON.stringify({ token: 'test', expires: 0 })]) {
		const host = {
			origin: 'https://example.org',
			secrets: {
				get: async () => value,
				set: async () => {},
				delete: async () => true,
			},
		};
		const { error } = await cloudCommand(
			['--account', account, '--origin', origin, 'entries'],
			host,
		);
		expect(error?.name).toBe('NeedsConnection');
	}
});

const account = 'a'.repeat(32);
const other = 'b'.repeat(32);
const origin = 'https://tasks.example';
const options = { account, origin };

function fixture() {
	const expires = Math.floor(Date.now() / 1000) + 3600;
	const saved = { account, token: 'original', expires };
	const listing = {
		account,
		access: 'edit',
		expires,
		app: 'app-' + 'e'.repeat(32),
		origin,
	};
	const calls: { url: string; authorization: string | null; input: string }[] =
		[];
	let mode: 'normal' | 'denied' | 'revoked' | 'redirect' | 'cut' = 'normal';
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(request) {
			const url = new URL(request.url).pathname;
			calls.push({
				url,
				authorization: request.headers.get('authorization'),
				input: await request.text(),
			});
			if (mode === 'denied') return new Response(null, { status: 403 });
			if (mode === 'revoked') return new Response(null, { status: 401 });
			if (mode === 'redirect')
				return Response.redirect(new URL('/wrong', request.url).href, 307);
			if (url === '/v1/grant') return Response.json(listing);
			if (mode === 'cut') return new Response('');
			if (url === '/v1/collections')
				return Response.json({
					app: 'site:site_tasks',
					collections: [{ collection: 'notes', kind: 'records' }],
				});
			const row = { key: '水', source: 'water' };
			if (
				url === '/v1/records/notes' &&
				new URL(request.url).search === '?cursor=a%20%26%20b'
			)
				return Response.json({ records: [row], nextCursor: null });
			if (request.method === 'GET' && url.startsWith('/v1/records/notes/'))
				return Response.json(row);
			if (url === '/v1/documents/board' && request.method === 'GET')
				return Response.json({
					name: 'board',
					generation: 2,
					format: 'yjs',
					state: 'AAA=',
				});
			if (url === '/v1/documents/board' && request.method === 'DELETE')
				return Response.json({ deleted: true, generation: 2 });
			return Response.json(
				{
					error: {
						code: 'conflict',
						message: 'Check the saved value.',
						current: 'kept',
					},
				},
				{ status: 409 },
			);
		},
	});
	const host = {
		origin: server.url.origin,
		secrets: {
			get: async ({ service, name }: { service: string; name: string }) =>
				service === 'epicenter-cli:' + server.url.origin + ':' + account &&
				name === origin
					? JSON.stringify(saved)
					: null,
			set: async () => {},
			delete: async () => true,
		},
	};
	return {
		host,
		listing,
		saved,
		calls,
		setMode(value: typeof mode) {
			mode = value;
		},
		close: () => server.stop(true),
	};
}

test('a script holds the verified grant, even after another login replaces the grant', async () => {
	const f = fixture();
	try {
		const opened = await openHostedGrant(f.host, options);
		if (opened.error !== null) throw opened.error;
		const notes = opened.data;
		expect(notes.actions.map((a) => a.name)).toContain('write');
		expect(JSON.stringify(notes)).not.toContain('original');
		f.saved.account = other;
		f.saved.token = 'replacement';
		const input = { collection: 'notes', key: 'trip', base: null, next: '茶' };
		const answer = await notes.call('write', input);
		expect(answer.error).toMatchObject({ name: 'Conflict', current: 'kept' });
		expect(f.calls[1]).toEqual({
			url: '/v1/records/notes/trip',
			authorization: 'Bearer original',
			input: JSON.stringify({ base: null, next: '茶' }),
		});
		expect((await notes.call('../other')).error?.name).toBe('NotStarted');
		expect((await notes.call('write', { bad: 1n })).error?.name).toBe(
			'NotStarted',
		);
		expect(f.calls).toHaveLength(2);
		f.setMode('cut');
		expect((await notes.call('write', input)).error?.name).toBe('Unreachable');
		f.setMode('redirect');
		expect((await notes.call('write', input)).error).not.toBeNull();
		expect(f.calls.some((call) => call.url === '/wrong')).toBe(false);
		f.setMode('revoked');
		expect(
			(await notes.call('get', { collection: 'notes', key: 'trip' })).error
				?.name,
		).toBe('NeedsConnection');
	} finally {
		await f.close();
	}
});

test('a grant must match the saved and live destination before a script receives a caller', async () => {
	const f = fixture();
	try {
		expect(
			(await openHostedGrant(f.host, { ...options, account: other })).error
				?.name,
		).toBe('NeedsConnection');
		expect(f.calls).toHaveLength(0);
		expect(
			(
				await openHostedGrant(f.host, {
					...options,
					origin: 'https://nihongo.example',
				})
			).error?.name,
		).toBe('NeedsConnection');
		f.listing.origin = 'https://other.example';
		expect((await openHostedGrant(f.host, options)).error?.name).toBe(
			'NotStarted',
		);
		f.listing.origin = origin;
		f.listing.account = other;
		expect((await openHostedGrant(f.host, options)).error?.name).toBe(
			'NotStarted',
		);
		f.listing.account = account;
		f.listing.access = 'read';

		const result = await openHostedGrant(f.host, options);
		if (result.error !== null) throw result.error;
		expect((await result.data.call('write', {})).error?.name).toBe(
			'AccessDenied',
		);
		const input = {
			collection: 'notes',
			key: 'trip',
			base: null,
			next: 'secret',
		};
		for (const action of ['write', 'sync', '../other'])
			expect((await result.data.requestRecords(action, input)).status).toBe(
				403,
			);
		expect(
			(await result.data.requestRecords('get', { ...input, key: '../other' }))
				.status,
		).toBe(400);
		expect(f.calls.every((c) => c.url === '/v1/grant')).toBe(true);
		f.setMode('redirect');
		expect((await openHostedGrant(f.host, options)).error).not.toBeNull();
		expect(f.calls.some((c) => c.url === '/wrong')).toBe(false);
	} finally {
		await f.close();
	}
});

test('one saved grant per issuer, account and origin, with explicit logout before replacement', async () => {
	const values = new Map<string, string>();
	const revoked: string[] = [];
	let number = 0;
	let owner = account;
	let site = origin;
	using server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			switch (url.pathname) {
				case '/oauth/device_authorization':
					return Response.json({
						user_code: 'FIXTURE',
						device_code: 'test',
						verification_uri: url.origin + '/device',
						expires_in: 60,
						interval: 0.001,
					});
				case '/oauth/token':
					return Response.json({
						grants: [
							{
								access_token: 'grant' + ++number,
								capability: 'data:read',
								token_type: 'Bearer',
								expires_in: 3600,
							},
						],
					});
				case '/oauth/revoke':
					revoked.push(((await request.json()) as { token: string }).token);
					return new Response('');
				default:
					return Response.json({
						account: owner,
						access: 'read',
						expires: Date.now() / 1000 + 3600,
						app: 'app-' + 'a'.repeat(32),
						origin: site,
					});
			}
		},
	});
	const key = ({ service, name }: { service: string; name: string }) =>
		JSON.stringify([service, name]);
	const host = {
		origin: server.url.origin,
		secrets: {
			get: async (k) => values.get(key(k)) ?? null,
			set: async (k) => {
				values.set(key(k), k.value);
			},
			delete: async (k) => values.delete(key(k)),
		},
	} satisfies Parameters<typeof cloudCommand>[1];
	const login = () => cloudCommand(['login', '--origin', site], host);
	try {
		expect((await login()).error).toBeNull();
		expect((await login()).error?.name).toBe('NotStarted');
		expect(revoked).toEqual(['grant2']);
		owner = other;
		expect((await login()).error).toBeNull();
		site = 'https://second.example';
		expect((await login()).error).toBeNull();
		expect(values.size).toBe(3);
		expect(
			(
				await cloudCommand(
					['logout', '--account', account, '--origin', origin],
					host,
				)
			).error,
		).toBeNull();
		expect(revoked).toEqual(['grant2', 'grant1']);
		expect(values.size).toBe(2);
		expect(
			(
				await openHostedGrant(
					{ ...host, origin: 'https://other.example' },
					{ account: owner, origin: site },
				)
			).error?.name,
		).toBe('NeedsConnection');
	} finally {
		await server.stop(true);
	}
});

test('only an edit grant can delete a Cloud document and the grant stays bound', async () => {
	const f = fixture();
	try {
		const signal = new AbortController().signal;
		const editor = await openHostedGrant(f.host, options);
		if (editor.error) throw editor.error;
		f.listing.access = 'read';
		const reader = await openHostedGrant(f.host, options);
		if (reader.error) throw reader.error;
		expect(
			(await reader.data.requestDocumentRemoval('board', signal)).status,
		).toBe(403);
		expect(
			(await editor.data.requestDocumentRemoval('../other', signal)).status,
		).toBe(400);
		expect(f.calls).toHaveLength(2);
		f.saved.token = 'replacement';
		const reply = await editor.data.requestDocumentRemoval('board', signal);
		expect(await reply.json()).toEqual({ deleted: true, generation: 2 });
		expect(f.calls[2]).toEqual({
			url: '/v1/documents/board',
			authorization: 'Bearer original',
			input: '',
		});
	} finally {
		await f.close();
	}
});

test('grant discovery and all request paths distinguish a revoked login from forbidden access', async () => {
	const f = fixture();
	try {
		const result = await openHostedGrant(f.host, options);
		if (result.error) throw result.error;
		const grant = result.data;
		for (const [mode, status, expected] of [
			['revoked', 401, 'NeedsConnection'],
			['denied', 403, 'AccessDenied'],
		] as const) {
			f.setMode(mode);
			expect((await openHostedGrant(f.host, options)).error?.name).toBe(
				expected,
			);
			expect((await grant.call('collections')).error?.name).toBe(expected);
			expect(
				(await grant.requestRecords('list', { collection: 'notes' })).status,
			).toBe(status);
			expect(
				(
					await grant.requestDocumentRemoval(
						'board',
						new AbortController().signal,
					)
				).status,
			).toBe(status);
		}
		expect(f.calls).toHaveLength(9);
	} finally {
		await f.close();
	}
});

test('an open grant stops expired calls locally across all three transport paths', async () => {
	const f = fixture();
	const now = Date.now;
	try {
		const result = await openHostedGrant(f.host, options);
		if (result.error) throw result.error;
		const grant = result.data;
		Date.now = () => grant.expires * 1000;
		expect((await grant.call('collections')).error?.name).toBe(
			'NeedsConnection',
		);
		expect(
			(await grant.requestRecords('list', { collection: 'notes' })).status,
		).toBe(401);
		expect(
			(
				await grant.requestDocumentRemoval(
					'board',
					new AbortController().signal,
				)
			).status,
		).toBe(401);
		expect(f.calls).toHaveLength(1);
	} finally {
		Date.now = now;
		await f.close();
	}
});

test('typed site reads stay on the verified grant and need no library identifier', async () => {
	const f = fixture();
	try {
		f.listing.access = 'read';
		const opened = await openHostedGrant(f.host, options);
		if (opened.error) throw opened.error;
		const site = opened.data;
		f.saved.token = 'different';
		expect('apps' in site).toBe(false);
		expect((await site.collections()).data).toEqual([
			{ collection: 'notes', kind: 'records' },
		]);
		const row = { key: '水', source: 'water' };
		expect((await site.records('notes', 'a & b')).data).toEqual({
			records: [row],
			nextCursor: null,
		});
		expect((await site.record('notes', '水')).data).toEqual(row);
		expect(unwrap(await site.document('board')).generation).toBe(2);
		expect(f.calls.map((c) => c.url)).toEqual([
			'/v1/grant',
			'/v1/collections',
			'/v1/records/notes',
			'/v1/records/notes/%E6%B0%B4',
			'/v1/documents/board',
		]);
		expect(f.calls.every((c) => c.authorization === 'Bearer original')).toBe(
			true,
		);
		expect((await site.document('../other')).error?.name).toBe('NotStarted');
		expect((await site.records('notes', '..')).error?.name).toBe('NotStarted');
		expect(f.calls).toHaveLength(5);
		expect((await site.record('notes', 'mismatch')).error?.name).toBe(
			'Unreachable',
		);
		f.setMode('redirect');
		expect((await site.collections()).error?.name).toBe('Unreachable');
		expect(f.calls.some((c) => c.url === '/wrong')).toBe(false);
		f.setMode('denied');
		expect((await site.document('board')).error?.name).toBe('AccessDenied');
		f.setMode('revoked');
		expect((await site.document('board')).error?.name).toBe('NeedsConnection');
	} finally {
		await f.close();
	}
});
