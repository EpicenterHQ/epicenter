import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Ok } from 'wellcrafted/result';
import { expectErr } from 'wellcrafted/testing';

import { defineAction } from '../action.js';
import { defineEpicenter } from '../epicenter.js';
import { field } from '../field.js';
import { programOf } from './program.js';
import { callAction } from './run.js';

const folder = mkdtempSync(join(tmpdir(), 'epicenter-program-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const program = programOf(
	defineEpicenter({
		actions: {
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
	folder,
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
