import { expect, spyOn, test } from 'bun:test';

import { MutationObserver, QueryClient } from '@tanstack/query-core';

import { actionBody } from '../src/blob.js';
import type { ConsoleEntry } from '../src/call.js';
import { objectSchema } from '../src/field.js';
import { resolveAction } from './discovery.js';
import { execution, lastRun } from './execution.js';

function consoleTab() {
	const client = new QueryClient();
	const updates: unknown[] = [];
	const runner = execution(client, (value) => updates.push(value));
	const observer = new MutationObserver(client, runner.options);
	function submit(
		action = 'add',
		body: string | FormData = '{}',
		entry?: ConsoleEntry,
	) {
		let result: Promise<unknown> | undefined;
		const resolved = resolveAction(
			'tasks',
			{ name: action, description: action, input: objectSchema({}) },
			entry && { [`tasks.${action}`]: entry },
		);
		runner.submit(resolved, body, (request) => {
			result = observer.mutate(request);
		});
		return result;
	}
	return { submit, reminder: runner.reminder, updates, observer };
}

test('Run captures the input and address, accepts false and drops same-turn repeats', async () => {
	using send = spyOn(globalThis, 'fetch').mockResolvedValue(
		new Response('{"update":0}\n{"answer":{"data":false,"error":null}}\n'),
	);
	const { submit, observer, updates } = consoleTab();
	expect(lastRun(observer.getCurrentResult())).toBeUndefined();
	const draft = { title: 'Original' };
	const first = submit('add', actionBody(draft));
	draft.title = 'Changed';
	expect(submit()).toBeUndefined();
	expect(submit('list')).toBeUndefined();
	expect(await first).toBe(false);
	expect(lastRun(observer.getCurrentResult())).toMatchObject({
		status: 'success',
		title: 'Response received',
		data: false,
		action: { address: 'tasks.add' },
	});
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls[0]?.[0]).toBe('/actions/tasks/add');
	expect(send.mock.calls[0]?.[1]?.body).toBe('{"title":"Original"}');
	expect(updates).toEqual([0, undefined]);
});

test('a successful HTTP response can still report refusal, an exception or an app error', async () => {
	for (const [name, title] of [
		['NotStarted', 'Did not start'],
		['Threw', 'Started, then failed'],
		['Missing', 'Failed · Missing'],
	] as const) {
		const error = { name, message: 'Could not save' };
		using send = spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(`${JSON.stringify({ answer: { data: null, error } })}\n`),
		);
		const { submit, observer, reminder } = consoleTab();
		await expect(submit()).rejects.toEqual(error);
		const answer = observer.getCurrentResult();
		expect(answer.isError).toBe(true);
		expect(lastRun(answer)).toMatchObject({ status: 'error', title, error });
		expect(!!reminder('tasks.add')).toBe(name === 'Threw');
		expect(send).toHaveBeenCalledTimes(1);
	}
});

test('a cut stream requires review even after another action finishes', async () => {
	using send = spyOn(globalThis, 'fetch')
		.mockResolvedValueOnce(new Response('{"update":"started"}\n'))
		.mockResolvedValueOnce(
			new Response('{"answer":{"data":[],"error":null}}\n'),
		)
		.mockResolvedValueOnce(
			new Response('{"answer":{"data":null,"error":null}}\n'),
		);
	const { submit, reminder, observer } = consoleTab();
	await expect(submit()).rejects.toMatchObject({ name: 'Unreachable' });
	expect(lastRun(observer.getCurrentResult())?.title).toBe('Outcome unknown');
	expect(submit()).toBeUndefined();
	expect(await submit('list')).toEqual([]);
	expect(submit()).toBeUndefined();
	expect(lastRun(observer.getCurrentResult())).toMatchObject({
		action: { address: 'tasks.list' },
		data: [],
	});
	const acknowledge = reminder('tasks.add');
	expect(acknowledge).toBeDefined();
	acknowledge?.();
	expect(await submit()).toBeNull();
	expect(lastRun(observer.getCurrentResult())).toMatchObject({
		status: 'success',
		data: null,
	});
	expect(send).toHaveBeenCalledTimes(3);
});

test('Stop waiting aborts only the submitted upload and never retries it', async () => {
	const sent = Promise.withResolvers<void>();
	const upload = Object.assign(
		(_url: unknown, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () =>
					reject(new Error('Stopped')),
				);
				sent.resolve();
			}),
		{ preconnect: fetch.preconnect },
	);
	using send = spyOn(globalThis, 'fetch').mockImplementation(upload);
	const { submit, observer, reminder } = consoleTab();
	const body = actionBody({ audio: new Blob(['a']) });
	const result = submit('upload', body);
	await sent.promise;
	expect(send.mock.calls[0]?.[1]?.body).toBe(body);
	const running = lastRun(observer.getCurrentResult(), 0);
	expect(running).toMatchObject({
		status: 'pending',
		progress: 0,
		title: 'Running',
	});
	if (running?.status !== 'pending') throw new Error('Upload must be pending');
	running.stop();
	expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
	await expect(result).rejects.toMatchObject({ name: 'Unreachable' });
	expect(reminder('tasks.upload')).toBeDefined();
	expect(send).toHaveBeenCalledTimes(1);
});

test('an interrupted shared action requires review through every alias', async () => {
	using send = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(''));
	const { submit, reminder } = consoleTab();
	await expect(
		submit('transcribe', '{}', { shared: 'voice.transcribe' }),
	).rejects.toBeDefined();
	expect(send.mock.calls[0]?.[0]).toBe('/actions/tasks/transcribe');
	expect(reminder('voice.transcribe')).toBeDefined();
	expect(reminder('tasks.transcribe')).toBeUndefined();
	expect(submit('alias', '{}', { shared: 'voice.transcribe' })).toBeUndefined();
	expect(send).toHaveBeenCalledTimes(1);
});

const cases: ConsoleEntry[] = [
	{},
	{ confirm: { label: 'Publish' } },
	{ confirm: { label: 'Discard', danger: true } },
	{ readOnly: true },
	{ readOnly: true, confirm: { label: 'Look up' } },
];

test('only readOnly lets a person repeat an interrupted action, regardless of review', async () => {
	for (const entry of cases) {
		using send = spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response(''))
			.mockResolvedValueOnce(
				new Response('{"answer":{"data":true,"error":null}}\n'),
			);
		const { submit, reminder, observer } = consoleTab();
		const action = entry.readOnly ? 'delete' : 'list';
		await expect(submit(action, '{}', entry)).rejects.toMatchObject({
			name: 'Unreachable',
		});
		expect(!!reminder(`tasks.${action}`)).toBe(!entry.readOnly);
		expect(send).toHaveBeenCalledTimes(1);
		expect(lastRun(observer.getCurrentResult())).toMatchObject({
			status: 'error',
			title: entry.readOnly ? 'Read interrupted' : 'Outcome unknown',
			warning: true,
		});
		expect(await submit(action, '{}', entry)).toBe(
			entry.readOnly ? true : undefined,
		);
	}
});

test('an exception may leave changes but a server refusal never started the action', async () => {
	for (const entry of cases) {
		for (const name of ['NotStarted', 'Threw'] as const) {
			using send = spyOn(globalThis, 'fetch').mockResolvedValue(
				new Response(
					`${JSON.stringify({
						answer: { data: null, error: { name, message: 'Stopped' } },
					})}\n`,
				),
			);
			const { submit, reminder } = consoleTab();
			await expect(
				submit('reply', '{}', { ...entry, shared: 'chat.reply' }),
			).rejects.toMatchObject({ name });
			expect(send).toHaveBeenCalledTimes(1);
			expect(!!reminder('chat.reply')).toBe(
				name === 'Threw' && !entry.readOnly,
			);
		}
	}
});
