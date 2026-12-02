import { describe, expect, test } from 'bun:test';
import { defineAction, field, Ok } from '@epicenter/app/action';
import { createRun } from './run';

const { run, listing } = createRun({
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
