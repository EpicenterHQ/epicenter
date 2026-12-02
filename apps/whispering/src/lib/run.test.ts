import { describe, expect, test } from 'bun:test';
import { defineAction, field, Ok } from '@epicenter/core/action';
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
});

/** Make the call `request` as a caller outside would, and give its answer. */
const outside = async (request: string) =>
	JSON.parse(await call(request)).answer;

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
		expect(error?.message).toContain('echo, ping');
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
	]);
	expect(listing[0]?.input.required).toEqual(['word']);
});

describe('call, from outside the window', () => {
	test('answers one line of JSON with the answer as one line', async () => {
		const line = await call('{"action":"echo","input":{"word":"hi"}}');
		expect(line).toBe('{"answer":{"data":{"word":"hi"},"error":null}}');
	});

	test('takes a call with no input', async () => {
		expect(await outside('{"action":"ping"}')).toEqual({
			data: null,
			error: null,
		});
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
			const { error } = await outside(line);
			expect(error).toMatchObject({
				name: 'NotStarted',
				next: 'whispering actions',
			});
		}
	});

	test('refuses an unknown action and input that does not fit, as run does', async () => {
		const unknown = await outside('{"action":"pong"}');
		expect(unknown.error.message).toContain('echo, ping');
		const misfit = await outside('{"action":"echo","input":"hi"}');
		expect(misfit.error).toMatchObject({ name: 'NotStarted' });
	});

	test('answers the listing as data for the word "actions"', async () => {
		const { data } = await outside('{"action":"actions"}');
		expect(data).toEqual(JSON.parse(JSON.stringify(listing)));
		expect(data[0]).toMatchObject({
			name: 'echo',
			description: 'Say a word back',
			input: { required: ['word'] },
		});
	});
});
