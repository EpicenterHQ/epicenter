import { expect, test } from 'bun:test';

import { cloudCommand, openHostedOwner } from './cloud.js';

const account = 'a'.repeat(32);
const target = ['--account', account, '--owner'];
const login = {
	account,
	scope: 'owner:read',
	token: 'first',
	expires: Math.floor(Date.now() / 1000) + 3600,
};

function fixture() {
	const saved = { ...login };
	const calls: string[] = [];
	let status = 200;
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			calls.push(
				[
					req.method,
					url.pathname + url.search,
					req.headers.get('authorization'),
				].join(' '),
			);
			if (status === 307)
				return Response.redirect(new URL('/wrong', req.url).href, 307);
			if (status !== 200) return new Response(null, { status });
			return Response.json({
				records: [{ key: '水', source: 'water' }],
				nextCursor: null,
			});
		},
	});
	const origin = server.url.origin;
	const host = {
		origin,
		secrets: {
			get: async ({ service, name }: { service: string; name: string }) =>
				service === 'epicenter-cli:' + origin + ':' + account &&
				name === 'owner:read'
					? JSON.stringify(saved)
					: null,
			set: async () => {
				throw Error('unexpected save');
			},
			delete: async () => {
				throw Error('unexpected delete');
			},
		},
	};
	return {
		host,
		saved,
		calls,
		setStatus(n: number) {
			status = n;
		},
		close: () => server.stop(true),
	};
}

test('owner reads retain the temporary credential and encode app and cursor separately', async () => {
	const f = fixture();
	try {
		const result = await openHostedOwner(f.host, account);
		if (result.error) throw result.error;
		const owner = result.data;
		expect(JSON.stringify(owner)).not.toContain('first');
		f.saved.token = 'replacement';
		const page = await owner.records(
			'origin:https://example.org',
			'notes',
			'a & b',
		);
		expect(page.data).toEqual({
			records: [{ key: '水', source: 'water' }],
			nextCursor: null,
		});
		expect(f.calls).toEqual([
			'GET /v1/apps/origin%3Ahttps%3A%2F%2Fexample.org/records/notes?cursor=a%20%26%20b Bearer first',
		]);
		expect((await owner.apps()).error?.name).toBe('Unreachable');
		for (const [status, error] of [
			[401, 'NeedsConnection'],
			[403, 'AccessDenied'],
			[404, 'Refused'],
			[307, 'Unreachable'],
		] as const) {
			f.setStatus(status);
			expect((await owner.apps()).error?.name).toBe(error);
		}
		expect(f.calls).toHaveLength(6);
	} finally {
		await f.close();
	}
});

test('owner and site access cannot substitute for each other or accept writes', async () => {
	const f = fixture();
	try {
		for (const args of [
			['login', '--owner', '--access', 'edit'],
			['login', '--owner', '--origin', 'https://example.org'],
			['--account', account, '--origin', 'owner:read', 'apps'],
			[...target, 'write', 'app:test', 'notes', 'key'],
			[...target, 'sync'],
			[...target, 'record', 'app:test', 'notes', '..'],
			[...target, 'collections', '..'],
			[...target, 'document', 'site:test', '../notes'],
			['logout', ...target, 'apps'],
		])
			expect((await cloudCommand(args, f.host)).error?.name).toBe('NotStarted');
		expect((await openHostedOwner(f.host, 'b'.repeat(32))).error?.name).toBe(
			'NeedsConnection',
		);
		f.saved.account = 'b'.repeat(32);
		expect((await openHostedOwner(f.host, account)).error?.name).toBe(
			'NotStarted',
		);
		f.saved.account = account;
		f.saved.scope = 'data:read';
		expect((await openHostedOwner(f.host, account)).error?.name).toBe(
			'NotStarted',
		);
		f.saved.scope = 'owner:read';
		f.saved.expires = 1;
		expect((await cloudCommand([...target, 'apps'], f.host)).error?.name).toBe(
			'NeedsConnection',
		);
		expect(f.calls).toEqual([]);
	} finally {
		await f.close();
	}
});
