import { expect, test } from 'bun:test';
import Type from 'typebox';
import { defineAction } from './action.js';
import { runCli } from './cli.js';

test('help and malformed inputs never invoke the local action', async () => {
	const writes: string[] = [];
	const add = defineAction({
		description: 'Save a title.',
		input: { title: Type.String(), copies: Type.Optional(Type.Integer({ minimum: 1 })) },
		run: ({ title, copies = 1 }) => writes.push(...Array(copies).fill(title)),
	});
	const cli = (...args: string[]) => runCli({ tasks: { add } }, ['tasks', 'add', ...args]);
	expect(await cli('--help')).toContain('--title [--copies]');
	await expect(cli('{}')).rejects.toThrow('Invalid input');
	await expect(cli('--title', 'X', '--copies', '0')).rejects.toThrow('Invalid input');
	expect(writes).toEqual([]);
	await cli('--title', '123', '--copies', '2');
	await cli('{"title":"last"}');
	expect(writes).toEqual(['123', '123', 'last']);
});
