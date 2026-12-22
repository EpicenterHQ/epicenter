import { expect, test } from 'bun:test';

import { Ok } from 'wellcrafted/result';

import { openHostedProfile, profileCommand } from './profile.js';

test('invalid hosted targets never read credentials or run commands', async () => {
	const unexpected = () => {
		throw Error('Unexpected profile access');
	};
	const host = {
		origin: 'https://example.org',
		secrets: { get: unexpected, set: unexpected, delete: unexpected },
	};
	for (const args of [
		['--profile'],
		['--profile', '../other'],
		['--profile', 'study', 'serve'],
		['--profile', 'study', '--url', 'https://elsewhere.example'],
		['--profile', 'study', '--port', '8000'],
		['--profile', 'study', 'build'],
		['login', '--profile', 'study', '--access', 'all'],
		['logout', '--profile', 'study', 'other'],
	]) {
		const { error } = await profileCommand(args, host, unexpected);
		expect(error?.name).toBe('NotStarted');
	}
});

test('a missing or expired profile cannot fall back to the local home', async () => {
	for (const value of [null, JSON.stringify({ token: 'test', expires: 0 })]) {
		const host = {
			origin: 'https://example.org',
			secrets: {
				get: async () => value,
				set: async () => {},
				delete: async () => true,
			},
		};
		const { error } = await profileCommand(
			['--profile', 'work', 'notes', 'entries'],
			host,
			async () => Ok(null),
		);
		expect(error?.name).toBe('NotStarted');
	}
});

const account = 'a'.repeat(32);
const other = 'b'.repeat(32);
const options = { profile: 'study', account, app: 'notes' };

function fixture() {
	const expires = Math.floor(Date.now() / 1000) + 3600;
	const saved = { account, token: 'original', expires };
	const listing = {
		account,
		access: 'edit',
		expires,
		apps: [
			{
				name: 'notes',
				actions: ['entries', 'get', 'write'].map((name) => ({
					name,
					description: name,
					input: { type: 'object' },
				})),
			},
		],
	};
	const calls: { url: string; authorization: string | null; input: string }[] =
		[];
	let mode: 'normal' | 'revoked' | 'redirect' | 'cut' = 'normal';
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
			if (mode === 'revoked') return new Response(null, { status: 401 });
			if (mode === 'redirect')
				return Response.redirect(new URL('/wrong', request.url).href, 307);
			if (url === '/actions/') return Response.json(listing);
			if (mode === 'cut') return new Response('');
			const error = {
				name: 'Conflict',
				message: 'Check the saved value.',
				current: 'kept',
			};
			return new Response(
				`${JSON.stringify({ answer: { data: null, error } })}\n`,
			);
		},
	});
	const host = {
		origin: server.url.origin,
		secrets: {
			get: async () => JSON.stringify(saved),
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

test('a script holds the verified grant, even after another login replaces the profile', async () => {
	const f = fixture();
	try {
		const opened = await openHostedProfile(f.host, options);
		if (opened.error !== null) throw opened.error;
		const notes = opened.data;
		expect(notes.actions.map((a) => a.name)).toEqual([
			'entries',
			'get',
			'write',
		]);
		expect(JSON.stringify(notes)).not.toContain('original');
		f.saved.account = other;
		f.saved.token = 'replacement';
		const input = { key: 'trip', base: null, next: { body: '茶', fields: {} } };
		const answer = await notes.call('write', input);
		expect(answer.error).toMatchObject({ name: 'Conflict', current: 'kept' });
		expect(f.calls[1]).toEqual({
			url: '/actions/notes/write',
			authorization: 'Bearer original',
			input: JSON.stringify(input),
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
		expect((await notes.call('get', { key: 'trip' })).error?.name).toBe(
			'NotStarted',
		);
	} finally {
		await f.close();
	}
});

test('a profile must match the saved and live destination before a script receives a caller', async () => {
	const f = fixture();
	try {
		expect(
			(await openHostedProfile(f.host, { ...options, account: other })).error
				?.name,
		).toBe('NotStarted');
		expect(f.calls).toHaveLength(0);
		expect(
			(await openHostedProfile(f.host, { ...options, app: 'nihongo' })).error
				?.name,
		).toBe('NotStarted');
		f.listing.account = other;
		expect((await openHostedProfile(f.host, options)).error?.name).toBe(
			'NotStarted',
		);
		f.listing.account = account;
		f.listing.access = 'read';
		f.listing.apps[0]?.actions.pop();
		const result = await openHostedProfile(f.host, options);
		if (result.error !== null) throw result.error;
		expect((await result.data.call('write', {})).error?.name).toBe(
			'NotStarted',
		);
		expect(f.calls.every((c) => c.url === '/actions/')).toBe(true);
		f.setMode('redirect');
		expect((await openHostedProfile(f.host, options)).error).not.toBeNull();
		expect(f.calls.some((c) => c.url === '/wrong')).toBe(false);
	} finally {
		await f.close();
	}
});
