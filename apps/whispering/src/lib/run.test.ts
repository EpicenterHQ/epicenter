import { describe, expect, test } from 'bun:test';
import { defineAction, Err, field, Ok } from '@epicenter/app/action';
import { createRun } from './run';

const { run, listing, call } = createRun({
	echo: defineAction({
		description: 'Say a word back',
		input: { word: field.text() },
		run: ({ word }) => Ok({ word }),
	}),
	ping: defineAction({
		description: 'Answer at once',
		input: {},
		run: () => Ok(null),
	}),
	wait: defineAction({
		description: 'Report, then wait for the caller to leave',
		input: {},
		async run(_input, update, signal) {
			update('waiting');
			await new Promise((resolve) => signal.addEventListener('abort', resolve));
			return Err({ name: 'Left' as const, message: 'The caller left' });
		},
	}),
});

/** Make the call `request` as a caller outside would, and give its lines and how to leave. */
function outside(request: string) {
	const left = new AbortController();
	const updates: string[] = [];
	const answer = call(request, {
		update: (line) => updates.push(line),
		signal: left.signal,
	}).then((line) => JSON.parse(line).answer);
	return { answer, updates, leave: () => left.abort() };
}

describe('run', () => {
	test('answers what the action returned', async () => {
		expect(await run('echo', { word: 'hi' })).toEqual({
			data: { word: 'hi' },
			error: null,
		});
	});

	test('takes no input as an empty one', async () => {
		expect(await run('ping')).toEqual({ data: null, error: null });
	});

	test('refuses an unknown name, naming the actions there are', async () => {
		const { error } = await run('pong');
		expect(error).toMatchObject({
			name: 'NotStarted',
			next: 'whispering actions',
		});
		expect(error?.message).toContain('echo, ping, wait');
	});

	test('refuses input that does not fit, before the action runs', async () => {
		const { error } = await run('echo', { word: 3 });
		expect(error?.name).toBe('NotStarted');
		expect(error?.message).toContain('word');
	});
});

test('lists each action with its description and input schema', () => {
	expect(listing.map(({ name, description }) => [name, description])).toEqual([
		['echo', 'Say a word back'],
		['ping', 'Answer at once'],
		['wait', 'Report, then wait for the caller to leave'],
	]);
	expect(listing[0]?.input.required).toEqual(['word']);
});

describe('call, from outside the window', () => {
	test('answers one line of JSON with the answer as one line', async () => {
		const line = await call('{"action":"echo","input":{"word":"hi"}}', {
			update() {},
			signal: new AbortController().signal,
		});
		expect(line).toBe('{"answer":{"data":{"word":"hi"},"error":null}}');
	});

	test('takes a call with no input', async () => {
		expect(await outside('{"action":"ping"}').answer).toEqual({
			data: null,
			error: null,
		});
	});

	test('sends each update as a line, and stops the action when the caller leaves', async () => {
		const { answer, updates, leave } = outside('{"action":"wait"}');
		await Promise.resolve();
		expect(updates).toEqual(['{"update":"waiting"}']);
		leave();
		expect((await answer).error).toMatchObject({ name: 'Left' });
	});

	test('refuses a line that is not a call, before anything runs', async () => {
		for (const line of [
			'',
			'copy-latest',
			'[]',
			'null',
			'{"input":{}}',
			'{"action":3}',
		]) {
			const { error } = await outside(line).answer;
			expect(error).toMatchObject({
				name: 'NotStarted',
				next: 'whispering actions',
			});
		}
	});

	test('refuses an unknown action and input that does not fit, as run does', async () => {
		const unknown = await outside('{"action":"pong"}').answer;
		expect(unknown.error.message).toContain('echo, ping, wait');
		const misfit = await outside('{"action":"echo","input":"hi"}').answer;
		expect(misfit.error).toMatchObject({ name: 'NotStarted' });
	});

	test('lists the actions for the word "actions", with the keys each takes', async () => {
		const { data } = await outside('{"action":"actions"}').answer;
		expect(data.split('\n')).toEqual([
			'echo  Say a word back (word)',
			'ping  Answer at once',
			'wait  Report, then wait for the caller to leave',
			'',
			`Run: whispering <action> '{"key":"value"}'`,
		]);
	});
});
