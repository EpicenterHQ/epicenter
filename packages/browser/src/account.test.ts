/// <reference types="bun" />
import { expect, test } from 'bun:test';

import { connectWith, intelligence } from './account';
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
									: { provider, dailyLimit: 20, audio: false },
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
		id = 'app-' + 'b'.repeat(32);
		expect((await cloud.reconnect()).error?.name).toBe('AccountMismatch');
		id = user;
		provider = 'Other';
		expect((await ai.reconnect()).error?.name).toBe('OfferChanged');
		expect((await ask()).error?.name).toBe('NeedsConnection');
		provider = 'AI';
		const count = prompts.length;
		const results = await Promise.all([cloud.reconnect(), cloud.reconnect()]);
		for (const result of results) expect(result.data).toBe(cloud);
		expect(prompts).toHaveLength(count + 1);
		expect(calls).toEqual([]);
		expect((await cloud.read()).status).toBe(200);
		expect((await ask()).error?.name).toBe('NeedsConnection');
		expect((await ai.reconnect()).data).toBe(ai);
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
