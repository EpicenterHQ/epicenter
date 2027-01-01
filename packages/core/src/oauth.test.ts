import { afterEach, expect, test } from 'bun:test';

import { unwrap } from 'wellcrafted/result';

import { oauthClient, type Registration } from './oauth.js';

const original = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = original;
});
const options = { server: 'https://personal.example', clientId: 'journal' };
function setup() {
	const state = {
		scope: '',
		authorizations: 0,
		calls: 0,
		spaceId: 'lang',
		offer: 'a',
		deny: false,
		wrongState: false,
		refresh: false,
		rejected: false,
	};
	const cloud = oauthClient<Registration>((_, issuer) => ({
		redirect: 'https://app.example/callback',
		async receive(link) {
			state.authorizations++;
			const url = new URL(link);
			expect(url.origin).toBe(options.server);
			expect(url.searchParams.get('code_challenge_method')).toBe('S256');
			state.scope = url.searchParams.get('scope')!;
			const response = new URL('https://app.example/callback');
			response.searchParams.set(
				'state',
				state.wrongState ? 'wrong' : url.searchParams.get('state')!,
			);
			response.searchParams.set('iss', issuer + '/api/auth');
			if (state.deny) response.searchParams.set('error', 'access_denied');
			else response.searchParams.set('code', 'fixture');
			return response;
		},
		close() {},
	}));
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = new URL(String(input));
		expect(url.origin).toBe(options.server);
		if (url.pathname.endsWith('/token'))
			return Response.json({
				access_token: 'ec_at_fixture',
				token_type: 'Bearer',
				scope: state.scope,
				expires_in: 3600,
				refresh_token: state.refresh ? 'unexpected' : undefined,
			});
		if (url.pathname === '/v1/me')
			return Response.json({
				id: 'app-' + (state.scope === 'intelligence' ? 'b' : 'a').repeat(32),
				scopes: state.scope.split(' '),
				...(state.scope === 'data intelligence'
					? {
							space: 'Languages',
							spaceId: state.spaceId,
							modelId: 'app-' + 'b'.repeat(32),
						}
					: {}),
				...(state.scope === 'data'
					? { space: 'Languages', spaceId: state.spaceId }
					: {
							intelligence: {
								id: state.offer,
								provider: 'test',
								dailyLimit: 5,
								audio: false,
							},
						}),
			});
		state.calls++;
		if (state.rejected) return new Response(null, { status: 401 });
		return Response.json({
			choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
		});
	}) as typeof fetch;
	return { cloud, state };
}
test('connect starts approval synchronously and never opens a popup for invalid flags', async () => {
	let popups = 0;
	const cloud = oauthClient(() => {
		popups++;
		return null;
	});
	for (const flags of [
		{},
		{ space: false },
		{ model: null },
		{ space: true, model: false },
		{ space: null, model: true },
		{ space: true, model: undefined },
	]) {
		// @ts-expect-error Exercise invalid input from JavaScript callers.
		const result = await cloud.connect({ ...options, ...flags });
		expect(result.error?.name).toBe('InvalidIssuer');
	}
	expect(popups).toBe(0);
	const pending = cloud.connect({ ...options, space: true });
	expect(popups).toBe(1);
	expect((await pending).error?.name).toBe('PopupBlocked');
});

test('connect requests exactly the selected scopes and returns only their handles', async () => {
	const { cloud, state } = setup();
	const library = unwrap(await cloud.connect({ ...options, space: true }));
	expect(state.scope).toBe('data');
	expect(Object.keys(library)).toEqual(['space']);
	expect(library.space.spaceId).toBe('lang');

	const ai = unwrap(await cloud.connect({ ...options, model: true }));
	expect(state.scope).toBe('intelligence');
	expect(Object.keys(ai)).toEqual(['model']);
	expect(ai.model.provider).toBe('test');

	const pair = unwrap(
		await cloud.connect({ ...options, space: true, model: true }),
	);
	expect(state.scope).toBe('data intelligence');
	expect(state.authorizations).toBe(3);
	expect(pair.space.id).toBe(library.space.id);
	expect(pair.model.id).toBe(ai.model.id);
	state.spaceId = 'other';
	expect((await pair.space.reconnect()).error?.name).toBe('AccountMismatch');
	expect(state.calls).toBe(0);
});

test('reject invalid registration before interaction, cancellation, malformed state and refresh credentials', async () => {
	const { cloud, state } = setup();
	expect(
		(
			await cloud.connect({
				...options,
				server: 'http://example.com',
				space: true,
			})
		).error?.name,
	).toBe('InvalidIssuer');
	expect(state.authorizations).toBe(0);
	state.deny = true;
	expect((await cloud.connect({ ...options, space: true })).error?.name).toBe(
		'ApprovalCancelled',
	);
	state.deny = false;
	state.wrongState = true;
	expect((await cloud.connect({ ...options, space: true })).error?.name).toBe(
		'AccessDenied',
	);
	state.wrongState = false;
	state.refresh = true;
	expect((await cloud.connect({ ...options, space: true })).error?.name).toBe(
		'AccessDenied',
	);
});
test('consent never transfers content and reconnect cannot rebind a local document', async () => {
	const { cloud, state } = setup();
	const { space } = unwrap(await cloud.connect({ ...options, space: true }));
	expect(state.scope).toBe('data');
	expect(space.name).toBe('Languages');
	expect('text' in space).toBe(false);
	state.spaceId = 'other';
	expect((await space.reconnect()).error?.name).toBe('AccountMismatch');
	expect(state.calls).toBe(0);
	space.disconnect();
	expect((await space.reconnect()).error?.name).toBe('Disconnected');
});
test('a rejected model stays quiet until explicit approval, and never replays a prompt', async () => {
	const { cloud, state } = setup();
	const { model } = unwrap(await cloud.connect({ ...options, model: true }));
	expect(state.scope).toBe('intelligence');
	expect('records' in model).toBe(false);
	state.rejected = true;
	for (let i = 0; i < 2; i++)
		expect((await model.text('hello')).error?.name).toBe('NeedsConnection');
	expect(state.calls).toBe(1);
	expect(state.authorizations).toBe(1);
	state.offer = 'changed';
	expect((await model.reconnect()).error?.name).toBe('OfferChanged');
	state.offer = 'a';
	state.rejected = false;
	for (const r of await Promise.all([model.reconnect(), model.reconnect()]))
		expect(unwrap(r)).toBe(model);
	expect(state.authorizations).toBe(3);
	expect(state.calls).toBe(1);
	expect(unwrap(await model.text('hello'))).toBe('hello');
});

test('one prompt returns two independently renewable handles without sending content', async () => {
	const { cloud, state } = setup();
	const { space, model } = unwrap(
		await cloud.connect({ ...options, space: true, model: true }),
	);
	expect(state.authorizations).toBe(1);
	expect(state.scope).toBe('data intelligence');
	expect(state.calls).toBe(0);
	expect(unwrap(await space.reconnect())).toBe(space);
	expect(state.scope).toBe('data');
	space.disconnect();
	expect(unwrap(await model.reconnect())).toBe(model);
	expect(state.scope).toBe('intelligence');
	expect(unwrap(await model.text('test'))).toBe('hello');
	expect(state.calls).toBe(1);
});
