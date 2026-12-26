import { expect, spyOn, test } from 'bun:test';

import { unwrap } from 'wellcrafted/result';

import { runCli } from './cli.js';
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
			if (url.pathname.endsWith('/--help') || url.pathname.endsWith('/-h'))
				return Response.json({
					key: url.pathname.split('/').at(-1),
					source: 'hello',
				});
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
		expect(unwrap(page)).toEqual({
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

test('owner CLI treats help flags as literal keys and cursors', async () => {
	const f = fixture();
	const output = spyOn(process.stdout, 'write').mockImplementation(() => true);
	try {
		for (const key of ['--help', '-h']) {
			for (const [verb, json] of [
				['record', true],
				['records', false],
			] as const) {
				const args = [
					...target,
					...(json ? ['--json'] : []),
					verb,
					'app:whispering',
					'notes',
					key,
				];
				expect(await runCli(args, f.host)).toBe(0);
				expect(f.calls.at(-1)).toContain(
					verb === 'record' ? '/notes/' + key : '?cursor=' + key,
				);
			}
		}
		expect(await runCli([...target, '--help'], f.host)).toBe(0);
		expect(f.calls).toHaveLength(4);
	} finally {
		output.mockRestore();
		await f.close();
	}
});

test('owner login replaces only a confirmed revoked credential', () =>
	checkReplacement('owner'));
test('site login replaces only a confirmed revoked credential', () =>
	checkReplacement('site'));

async function checkReplacement(kind: 'owner' | 'site') {
	const owner = kind === 'owner';
	const site = "https://o'hare.example";
	const args = owner ? ['login', '--owner'] : ['login', '--origin', site];
	const read = owner
		? [...target, 'apps']
		: ['--account', account, '--origin', site];
	const credential = owner
		? login
		: { token: login.token, expires: login.expires };
	const original = JSON.stringify(credential);
	const concurrent = JSON.stringify({ ...credential, token: 'another-login' });
	let saved = original;
	let mode: number | 'interrupted' | 'concurrent' = 200;
	const revoked: string[] = [];
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(req) {
			const { origin, pathname } = new URL(req.url);
			if (pathname === '/oauth/device_authorization')
				return Response.json({
					user_code: '123456',
					device_code: 'test',
					interval: 0.001,
					expires_in: 60,
					verification_uri: origin + '/device',
				});
			if (pathname === '/oauth/token')
				return Response.json({
					account_id: account,
					app: owner ? null : 'origin:' + site,
					grants: [
						{
							access_token: 'new' + mode,
							capability: owner ? 'owner:read' : 'data:read',
							token_type: 'Bearer',
							expires_in: 3600,
						},
					],
				});
			if (pathname === '/oauth/revoke') {
				const body = (await req.json()) as { token: string };
				revoked.push(body.token);
				return Response.json({});
			}
			const old = req.headers.get('authorization') === 'Bearer first';
			if (old && mode === 'interrupted') return new Response('{"incomplete":');
			if (old && mode === 'concurrent') {
				saved = concurrent;
				return new Response(null, { status: 401 });
			}
			const status = old && typeof mode === 'number' ? mode : 200;
			if (pathname === '/v1/grant') {
				return Response.json(
					{
						account,
						origin: site,
						access: 'read',
						expires: login.expires,
						app: 'app-' + 'a'.repeat(32),
					},
					{ status },
				);
			}
			return Response.json({ apps: [] }, { status });
		},
	});
	const host = {
		origin: server.url.origin,
		secrets: {
			get: async () => saved,
			set: async (entry: { value: string }) => {
				saved = entry.value;
			},
			delete: async () => false,
		},
	};
	try {
		for (mode of [200, 403, 503, 'interrupted'] as const) {
			const { error } = await cloudCommand(args, host);
			expect(error).not.toBeNull();
			if (mode === 403) {
				expect(error?.name).toBe('AccessDenied');
				expect(error?.message).toContain('saved login');
				expect(error?.message).toEndWith(
					`\nepicenter logout --account ${account} ${owner ? '--owner' : "--origin 'https://o'\\''hare.example'"}`,
				);
				if (owner) expect(error?.message).not.toContain(site);
				expect(error?.message).toContain('Review the destination');
			} else {
				expect(error?.message).not.toContain('epicenter logout');
			}
			expect(saved).toBe(original);
		}
		mode = 'concurrent';
		expect((await cloudCommand(args, host)).error?.name).toBe('NotStarted');
		expect(saved).toBe(concurrent);
		expect(revoked).toEqual([
			'new200',
			'new403',
			'new503',
			'newinterrupted',
			'newconcurrent',
		]);
		saved = original;
		mode = 401;
		expect((await cloudCommand(read, host)).error?.name).toBe(
			'NeedsConnection',
		);
		expect((await cloudCommand(args, host)).error).toBeNull();
		expect(JSON.parse(saved).token).toBe('new401');
		expect((await cloudCommand(read, host)).error).toBeNull();
		expect(revoked).toHaveLength(5);
	} finally {
		await server.stop(true);
	}
}
