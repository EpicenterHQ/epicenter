import { expect, test } from 'bun:test';
import { Ok } from 'wellcrafted/result';
import { expectErr } from 'wellcrafted/testing';
import { defineAction } from '../action.ts';
import { defineEpicenter } from '../epicenter.ts';
import { field } from '../field.ts';
import { programOf } from './program.ts';
import { callAction } from './run.ts';

const program = programOf(
	defineEpicenter({
		apps: {
			words: {
				description: 'Words',
				actions: {
					echo: defineAction({
						description: 'Echo a word',
						input: { word: field.text() },
						run: ({ word }) => Ok(word),
					}),
					broke: defineAction({
						description: 'Throw an error',
						input: {},
						run: () => {
							throw Error('broke');
						},
					}),
				},
			},
		},
	}),
);

test('valid input runs the action and answers with its data', async () => {
	const answer = await callAction(program, {
		app: 'words',
		action: 'echo',
		input: { word: 'hello' },
	});
	expect(answer).toStrictEqual({ data: 'hello', error: null });
});

test('invalid input answers NotStarted and names the app as the next command', async () => {
	const answer = await callAction(program, {
		app: 'words',
		action: 'echo',
		input: {},
	});
	expect(expectErr(answer)).toEqual({
		name: 'NotStarted',
		message: 'word is needed',
		next: 'epicenter words',
	});
});

test('an action that throws answers Threw', async () => {
	const answer = await callAction(program, {
		app: 'words',
		action: 'broke',
		input: {},
	});
	expect(expectErr(answer)).toEqual({ name: 'Threw', message: 'broke' });
});
