import { expect, test } from 'bun:test';

import Type from 'typebox';

import { defineAction } from './action.js';
import { runCli } from './cli.js';

test('help describes the actual schema; bad inputs never reach the action', async () => {
	const writes: string[] = [];
	const add = defineAction({
		description: 'Save a title.',
		input: {
			title: Type.String(),
			options: Type.Optional(
				Type.Object({ copies: Type.Integer({ minimum: 1 }) }),
			),
		},
		run: ({ title, options }) =>
			writes.push(...Array(options?.copies ?? 1).fill(title)),
	});
	const cli = (...args: string[]) =>
		runCli({ tasks: { add } }, ['tasks', 'add', ...args]);
	expect(await cli('--help')).toContain(JSON.stringify(add.input, null, 2));
	for (const args of [
		[],
		['{}'],
		['[]'],
		['null'],
		['{'],
		['--title', 'X'],
		['{"title":"X"}', '{}'],
		['{"title":"X","typo":1}'],
		['{"title":"X","options":{"copies":0}}'],
	])
		await expect(cli(...args)).rejects.toThrow();
	expect(writes).toEqual([]);
	await cli('{"title":"123","options":{"copies":2}}');
	await cli('{"title":"last"}');
	expect(writes).toEqual(['123', '123', 'last']);
});

test('no argument passes an empty object and keeps action defaults', async () => {
	const list = defineAction({
		description: 'List tasks',
		input: { limit: Type.Optional(Type.Integer()) },
		run: ({ limit = 10 }) => limit,
	});
	const commands = { tasks: { list } };
	expect(await runCli(commands, [])).toBe('tasks');
	expect(await runCli(commands, ['tasks'])).toContain('list  List tasks');
	expect(await runCli(commands, ['tasks', 'list'])).toBe(10);
});
