/// <reference types="bun" />
import { expect, test } from 'bun:test';

import { connectWith, intelligence } from './account';

test('renew one remembered permission per tab without replaying rejected requests', async () => {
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
	let replaced = false;
	let remembered = true;
	let status = 200;
	const events = new EventTarget();
	try {
		Date.now = () => now;
		globalThis.window = Object.assign(events, {
			open() {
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
					postMessage(message: { access: string; renew?: string }) {
						prompts.push(message);
						const data = message.access === 'data';
						queueMicrotask(() =>
							send({
								type: 'epicenter:connected',
								id: user,
								data,
								remembered,
								grantId: replaced ? 'different' : message.access,
								token: message.access + prompts.length,
								expires: now + 1000,
								intelligence: data
									? undefined
									: { provider: 'AI', dailyLimit: 20, audio: false },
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
		expect((await Promise.all([ask(), ask()])).map((r) => r.data)).toEqual([
			'ok',
			'ok',
		]);
		expect((await cloud.read()).status).toBe(200);
		expect(prompts.map((p) => p.renew)).toEqual([
			undefined,
			undefined,
			'intelligence',
			'data',
		]);
		expect(calls).toEqual([
			'Bearer intelligence3',
			'Bearer intelligence3',
			'Bearer data4',
		]);
		now += 1001;
		replaced = true;
		expect((await ask()).error?.name).toBe('ApprovalExpired');
		expect(calls).toHaveLength(3);
		status = 401;
		replaced = false;
		expect((await cloud.read()).status).toBe(401);
		expect(calls).toHaveLength(4);
		remembered = false;
		const once = (await intelligence(origin)).data!;
		const count = prompts.length;
		now += 1001;
		expect(
			(
				await once.text({
					instructions: '',
					messages: [],
					signal: new AbortController().signal,
				})
			).error?.name,
		).toBe('ApprovalExpired');
		expect(prompts).toHaveLength(count);
		expect(calls).toHaveLength(4);
	} finally {
		Date.now = original.now;
		globalThis.fetch = original.fetch;
		if (original.window === undefined)
			Reflect.deleteProperty(globalThis, 'window');
		else globalThis.window = original.window;
	}
});
