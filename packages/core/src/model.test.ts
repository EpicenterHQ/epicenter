import { expect, test } from 'bun:test';

import Type from 'typebox';
import { Ok } from 'wellcrafted/result';

import { modelErrors, modelMethods } from './model';

test('model errors preserve the provider reason and distinguish syntax from schema', async () => {
	const question = {
		instructions: 'Translate',
		messages: [],
		signal: new AbortController().signal,
		schema: Type.Object({ text: Type.String() }),
	};
	const ask = (reply: string) =>
		modelMethods(async () => Ok(reply)).json(question);
	expect((await ask('{')).error).toMatchObject({
		name: 'InvalidJson',
		reason: 'answered with invalid JSON',
	});
	expect((await ask('{}')).error?.name).toBe('UnexpectedShape');
	expect((await ask('{"text":"hello"}')).data).toEqual({ text: 'hello' });
	const limit = modelErrors.DailyLimitReached();
	expect(await modelMethods(async () => limit).json(question)).toBe(limit);
});
