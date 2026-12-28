/// <reference types="bun" />
import { expect, test } from 'bun:test';

import { connectWith, intelligence } from './account';
import { createRemote, remote } from './index';
import { ConnectionRequired } from './transport';

test('requests stay quiet, only explicit reconnect restores the original scope', async () => {
	const original = {
		window: globalThis.window,
		fetch: globalThis.fetch,
		now: Date.now,
	};
	const origin = 'https://account.example';
	const user = 'app-' + 'a'.repeat(32);
	let now = original.now();
	const prompts: { access: string; renew?: string }[] = [];
	const calls: string[] = [];
	let id = user;
	let provider = 'AI';
	let dailyLimit = 20;
	let offerId = 'original';
	let audio = false;
	let blocked = false;

	let status = 200;
	const events = new EventTarget();
	try {
		Date.now = () => now;
		globalThis.window = Object.assign(events, {
			open() {
				if (blocked) return null;
				const send = (data: object | string) =>
					events.dispatchEvent(
						Object.assign(new Event('message'), {
							origin,
							source: popup,
							data,
						}),
					);
				const popup = {
					closed: false,
					close() {
						this.closed = true;
					},
					postMessage(message: { access: string; renew?: string }) {
						prompts.push(message);
						const data = message.access === 'data';
						queueMicrotask(() =>
							send({
								type: 'epicenter:connected',
								id,
								data,
								remembered: true,
								grantId: message.access,
								token: message.access + prompts.length,
								expires: now + 1000,
								intelligence: data
									? undefined
									: { id: offerId, provider, dailyLimit, audio },
							}),
						);
					},
				};
				queueMicrotask(() => send('epicenter:ready'));
				return popup;
			},
		}) as unknown as Window & typeof globalThis;
		globalThis.fetch = ((_url, init) => {
			calls.push(new Headers(init?.headers).get('authorization')!);
			return Promise.resolve(
				Response.json(
					{ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] },
					{ status },
				),
			);
		}) as typeof fetch;
		const cloud = (
			await connectWith(
				(send) => ({ read: () => send('collections', {}) }),
				origin,
			)
		).data!;
		const ai = (await intelligence(origin)).data!;
		const ask = () =>
			ai.text({
				instructions: 'Translate',
				messages: [],
				signal: new AbortController().signal,
			});
		now += 1001;
		await expect(cloud.read()).rejects.toBeInstanceOf(ConnectionRequired);
		expect((await ask()).error?.name).toBe('NeedsConnection');
		expect(calls).toEqual([]);
		expect(prompts).toHaveLength(2);

		blocked = true;
		expect((await cloud.reconnect()).error?.name).toBe('PopupBlocked');
		blocked = false;
		dailyLimit = 200;
		id = 'app-' + 'b'.repeat(32);
		expect((await ai.reconnect()).error?.name).toBe('AccountMismatch');
		expect((await cloud.reconnect()).error?.name).toBe('AccountMismatch');
		id = user;
		offerId = 'changed';
		expect((await ai.reconnect()).error?.name).toBe('OfferChanged');
		offerId = 'original';
		audio = true;
		expect((await ai.reconnect()).error?.name).toBe('OfferChanged');
		audio = false;
		provider = 'Other';
		expect((await ai.reconnect()).error?.name).toBe('OfferChanged');
		expect((await ask()).error?.name).toBe('NeedsConnection');
		expect(ai.dailyLimit).toBe(20);
		provider = 'AI';
		const count = prompts.length;
		const results = await Promise.all([cloud.reconnect(), cloud.reconnect()]);
		for (const result of results) expect(result.data).toBe(cloud);
		expect(prompts).toHaveLength(count + 1);
		expect(calls).toEqual([]);
		expect((await cloud.read()).status).toBe(200);
		expect((await ask()).error?.name).toBe('NeedsConnection');
		expect((await ai.reconnect()).data).toBe(ai);
		expect(ai.dailyLimit).toBe(200);
		dailyLimit = 10;
		expect((await ai.reconnect()).data).toBe(ai);
		expect(ai.dailyLimit).toBe(10);
		expect((await ask()).data).toBe('ok');

		status = 403;
		expect((await ask()).error?.name).toBe('AccessDenied');
		status = 401;
		const before = prompts.length;
		await expect(cloud.read()).rejects.toBeInstanceOf(ConnectionRequired);
		await expect(cloud.read()).rejects.toBeInstanceOf(ConnectionRequired);
		expect((await ask()).error?.name).toBe('NeedsConnection');
		expect((await ask()).error?.name).toBe('NeedsConnection');
		expect(prompts).toHaveLength(before);
		expect(calls).toHaveLength(5);
		const pending = cloud.reconnect();
		cloud.disconnect();
		expect((await pending).error?.name).toBe('Disconnected');
		expect((await cloud.reconnect()).error?.name).toBe('Disconnected');
		status = 200;
		expect((await ai.reconnect()).data).toBe(ai);
		expect((await ask()).data).toBe('ok');
		ai.disconnect();
		expect((await ai.reconnect()).error?.name).toBe('Disconnected');
	} finally {
		Date.now = original.now;
		globalThis.fetch = original.fetch;
		if (original.window === undefined)
			Reflect.deleteProperty(globalThis, 'window');
		else globalThis.window = original.window;
	}
});

test('remote methods keep their server when passed to a button handler', async () => {
	const original = globalThis.window;
	const opened: string[] = [];
	try {
		globalThis.window = {
			open(url: string) {
				opened.push(url);
				return null;
			},
		} as unknown as Window & typeof globalThis;
		const { data, intelligence } = createRemote({
			server: 'https://home.example',
		});
		for (const server of [
			undefined,
			'',
			'invalid',
			'file:///journal',
			'http://home.example',
			'https://home.example/subpath',
			'https://home.example/?account=1',
			'https://home.example/#account',
			'https://user@home.example',
		]) {
			const invalid = createRemote({ server: server as string });
			expect((await invalid.data()).error?.name).toBe('InvalidIssuer');
			expect((await invalid.intelligence()).error?.name).toBe('InvalidIssuer');
		}
		expect(opened).toEqual([]);
		for (const request of [
			data,
			remote.intelligence,
			intelligence,
			remote.data,
		]) {
			expect((await request()).error?.name).toBe('PopupBlocked');
		}
		expect(opened).toEqual([
			'https://home.example/connect',
			'https://auth.epicenter.so/connect',
			'https://home.example/connect',
			'https://auth.epicenter.so/connect',
		]);
	} finally {
		if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
		else globalThis.window = original;
	}
});

test('connect rejects invalid requests before opening UI and keeps the configured issuer', async () => {
	const original = globalThis.window;
	const opened: string[] = [];
	try {
		globalThis.window = {
			open(url: string) {
				opened.push(url);
				return null;
			},
		} as unknown as Window & typeof globalThis;
		for (const input of [
			null,
			{},
			{ data: false, intelligence: false },
			{ data: 'true' },
			{ data: true, inteligence: true },
			Object.create({ data: true }),
		]) {
			expect((await remote.connect(input)).error?.name).toBe('InvalidRequest');
		}
		const both = { data: true, intelligence: true } as const;
		expect(
			(await createRemote({ server: 'bad' }).connect(both)).error?.name,
		).toBe('InvalidIssuer');
		const { connect } = createRemote({ server: 'https://home.example' });
		expect((await connect(both)).error?.name).toBe('PopupBlocked');
		expect(opened).toEqual(['https://home.example/connect']);
	} finally {
		if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
		else globalThis.window = original;
	}
});

test('connect accepts exactly the requested credentials or returns AccessDenied', async () => {
	const original = globalThis.window;
	const origin = 'https://home.example';
	const { connect } = createRemote({ server: origin });
	const data = {
		id: 'app-' + 'a'.repeat(32),
		grantId: 'd',
		data: true,
		token: 'one',
		expires: Date.now() + 60000,
	};
	const intelligence = {
		...data,
		grantId: 'i',
		data: false,
		token: 'two',
		intelligence: { provider: 'AI', dailyLimit: 20, audio: false },
	};
	const both = { data: true, intelligence: true } as const;
	const events = new EventTarget();
	const requests: string[] = [];
	let reply: object = data;
	try {
		globalThis.window = Object.assign(events, {
			open() {
				const send = (message: unknown) =>
					events.dispatchEvent(
						Object.assign(new Event('message'), {
							origin,
							source: popup,
							data: message,
						}),
					);
				const popup = {
					postMessage({ access }: { access: string }) {
						requests.push(access);
						queueMicrotask(() =>
							send({ type: 'epicenter:connected', ...reply }),
						);
					},
				};
				queueMicrotask(() => send('epicenter:ready'));
				return popup;
			},
		}) as unknown as Window & typeof globalThis;
		expect(Object.keys((await connect({ data: true })).data!)).toEqual([
			'data',
		]);
		reply = intelligence;
		expect(
			Object.keys((await connect({ intelligence: true, data: false })).data!),
		).toEqual(['intelligence']);
		reply = { grants: { data, intelligence } };
		const result = await connect(both);
		expect(result.error).toBeNull();
		expect(Object.keys(result.data!)).toEqual(['data', 'intelligence']);
		expect(requests).toEqual(['data', 'intelligence', 'both']);
		expect((await connect({ data: true })).error?.name).toBe('AccessDenied');
		reply = data;
		expect((await connect({ intelligence: true })).error?.name).toBe(
			'AccessDenied',
		);
		expect((await connect(both)).error?.name).toBe('AccessDenied');
		reply = { type: 'epicenter:intelligence-unavailable' };
		const unavailable = await connect(both);
		expect(unavailable.error?.name).toBe('IntelligenceUnavailable');
		expect(unavailable.data).toBeNull();
		expect(requests.at(-1)).toBe('both');
		for (const grants of [
			{ data },
			{ intelligence },
			{ data, intelligence, extra: data },
			{ data: intelligence, intelligence: data },
			{ data, intelligence: { ...intelligence, token: data.token } },
			{ data, intelligence: { ...intelligence, grantId: data.grantId } },
			{ data, intelligence: { ...intelligence, id: 'app-' + 'b'.repeat(32) } },
			{ data, intelligence: { ...intelligence, expires: 0 } },
			{ data, intelligence: { ...intelligence, intelligence: {} } },
		]) {
			reply = { grants };
			const denied = await connect(both);
			expect(denied.error?.name).toBe('AccessDenied');
			expect(denied.data).toBeNull();
		}
	} finally {
		if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
		else globalThis.window = original;
	}
});
