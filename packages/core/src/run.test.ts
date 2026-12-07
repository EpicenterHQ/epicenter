import { expect, test } from 'bun:test';
import { Compile } from 'typebox/compile';
import { Ok } from 'wellcrafted/result';
import { expectErr } from 'wellcrafted/testing';
import { defineAction } from './action.ts';
import { field } from './field.ts';
import { runAction } from './run.ts';

const echo = defineAction({
	description: 'Echo a word',
	input: { word: field.text() },
	run: ({ word }) => Ok(word),
});
const check = Compile(echo.input);

test('valid input runs the action and answers with its data', async () => {
	const answer = await runAction({ action: echo, check }, { word: 'hello' });
	expect(answer).toStrictEqual({ data: 'hello', error: null });
});

test('invalid input answers NotStarted with the given next command', async () => {
	const next = 'epicenter words';
	const answer = await runAction({ action: echo, check, next }, {});
	expect(expectErr(answer)).toEqual({
		name: 'NotStarted',
		message: 'word is needed',
		next,
	});
});

test('an action that throws answers Threw', async () => {
	const action = defineAction({
		description: 'Throw an error',
		input: {},
		run: () => {
			throw Error('broke');
		},
	});
	const answer = await runAction({ action, check: Compile(action.input) }, {});
	expect(expectErr(answer)).toEqual({ name: 'Threw', message: 'broke' });
});
