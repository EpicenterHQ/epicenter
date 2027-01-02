import { expect, expectTypeOf, test } from 'bun:test';

import { type Static, type TObject, Type } from 'typebox';
import { Value } from 'typebox/value';
import { Err, Ok } from 'wellcrafted/result';

import { type Action, type ActionContext, defineAction } from './action.js';
import type { Threw } from './answer.js';
import { defineEpicenter } from './epicenter.js';
import { field } from './field.js';

test('ordinary values and explicit failures share one inferred Result', async () => {
	const lookup = defineAction({
		description: 'Look up a row',
		input: { id: field.text() },
		async run({ id }) {
			if (id === 'missing')
				return Err({ name: 'MissingRow' as const, message: 'No row', id });
			if (id === 'broken') throw new Error('offline');
			return { id };
		},
	});
	const found = await lookup({ id: 'a' });
	expectTypeOf(found.data).toEqualTypeOf<{ id: string } | null>();
	expectTypeOf(found.error).toEqualTypeOf<
		{ name: 'MissingRow'; message: string; id: string } | Threw | null
	>();
	expect(found).toEqual(Ok({ id: 'a' }));
	expect(await lookup({ id: 'missing' })).toEqual(
		Err({ name: 'MissingRow', message: 'No row', id: 'missing' }),
	);
	expect(await lookup({ id: 'broken' })).toEqual(
		Err({ name: 'Threw', message: 'offline' }),
	);
});

test('only the outermost, exact Result shape is interpreted', async () => {
	const record = { ...Ok(false), source: 'cache' };
	const read = defineAction({ description: 'Read', run: () => record });
	const nested = defineAction({
		description: 'Return a Result as data',
		run: () => Ok(Ok(false)),
	});
	expectTypeOf((await read()).data).toEqualTypeOf<typeof record | null>();
	expect(await read()).toEqual(Ok(record));
	expect(await nested()).toEqual(Ok(Ok(false)));
	const malformed = defineAction({
		description: 'An untyped producer returned an invalid Result',
		// @ts-expect-error A malformed Result is not successful JSON data.
		run: () => Err('not a named error'),
	});
	expect((await malformed()).error?.name).toBe('Threw');
});

test('null is an explicit success; missing returns are not', async () => {
	const empty = defineAction({ description: 'No payload', run: () => null });
	expect(await empty()).toEqual(Ok(null));
	const missing = defineAction({
		description: 'Missing return',
		// Simulate an untyped JavaScript handler.
		run: () => undefined as never,
	});
	const wrapped = defineAction({
		description: 'Missing payload',
		// @ts-expect-error Ok does not make undefined JSON.
		run: () => Ok(undefined),
	});
	expect((await missing()).error?.name).toBe('Threw');
	expect((await wrapped()).error?.name).toBe('Threw');
});

const count = defineAction({
	description: 'Count to a number, saying each one',
	input: {
		to: field.integer({ minimum: 1 }),
		label: Type.Optional(field.text()),
	},
	async run({ to, label = 'n' }, { update }: ActionContext<{ at: number }>) {
		for (let at = 1; at <= to; at++) update({ at });
		return Ok(`${label}=${to}`);
	},
});

test('a native object keeps its options and infers mixed fields like shorthand', async () => {
	const input = Type.Object(
		{ title: field.text(), limit: Type.Optional(Type.Integer()) },
		{ additionalProperties: false, minProperties: 2 },
	);
	const read = defineAction({
		description: 'Read titles',
		input,
		run: ({ title, limit }) => title.slice(0, limit),
	});
	expect(read.input).toBe(input);
	expectTypeOf(read.input).toEqualTypeOf<typeof input>();
	expectTypeOf<Parameters<typeof read>[0]>().toEqualTypeOf<{
		title: string;
		limit?: number;
	}>();
	expect(Value.Check(read.input, { title: 'abc' })).toBe(false);
	expect(await read({ title: 'abc', limit: 2 })).toEqual(Ok('ab'));
});

test('only objects give the command named arguments', () => {
	for (const input of [
		Type.String(),
		Type.Array(Type.String()),
		Type.Union([Type.String(), Type.Integer()]),
	]) {
		expect(() =>
			// @ts-expect-error A top-level scalar, array or union is not a field map.
			defineAction({ description: 'Invalid', input, run: () => null }),
		).toThrow('Expected a TypeBox object');
	}
});

test('the schema validates the same input a generic caller can pass', async () => {
	expectTypeOf<Static<typeof count.input>>().toEqualTypeOf<
		Parameters<typeof count>[0]
	>();
	expect(Value.Check(count.input, { to: 0 })).toBe(false);
	expect(Value.Check(count.input, { to: 1, typo: 'n' })).toBe(false);
	function invoke<S extends TObject, T, U>(
		action: Action<Static<S>, T, U, S>,
		input: unknown,
	) {
		if (!Value.Check(action.input, input)) throw Error('Expected valid input');
		return action(input, { signal: new AbortController().signal });
	}
	expect(await invoke(count, { to: 1 })).toEqual(Ok('n=1'));
});

test('a direct call hands each update to its listener', async () => {
	const heard: unknown[] = [];
	const answer = await count({ to: 2 }, { onUpdate: (n) => heard.push(n) });
	expect(answer).toEqual(Ok('n=2'));
	expect(heard).toEqual([{ at: 1 }, { at: 2 }]);
});

test("a direct call's signal reaches run, and one without a signal never aborts", async () => {
	const waits = defineAction({
		description: 'Waits for its caller to leave',
		input: {},
		async run(_input, { signal }) {
			if (!signal.aborted)
				await new Promise((gone) =>
					signal.addEventListener('abort', gone, { once: true }),
				);
			return Ok('left');
		},
	});
	const leave = new AbortController();
	const answer = waits({}, { signal: leave.signal });
	leave.abort();
	expect(await answer).toEqual(Ok('left'));

	const signals = new Set<AbortSignal>();
	const seen = defineAction({
		description: 'Checks each call gets its own signal',
		input: {},
		run: (_input, { signal }) => {
			signals.add(signal);
			return Ok(signal.aborted);
		},
	});
	expect(await seen({})).toEqual(Ok(false));
	expect(await seen({})).toEqual(Ok(false));
	expect(signals.size).toBe(2);
});

/** Types only: checked, never run. */
export function typed() {
	const app = { count };
	// @ts-expect-error count has a required field
	void count();
	defineAction({
		description: 'Read',
		// @ts-expect-error presentation belongs to the caller
		console: { title: 'Read' },
		run: () => Ok(1),
	});
	// @ts-expect-error: serve is the command's own word.
	defineEpicenter({ actions: { serve: app } });

	const fixed = defineAction({
		description: 'Names its refusal',
		input: { n: field.integer() },
		run: ({ n }) =>
			n > 0 ? Ok(n) : Err({ name: 'NotPositive' as const, message: 'n <= 0' }),
	});
	const options = { signal: AbortSignal.abort(), onUpdate: () => {} };
	// @ts-expect-error fixed never reports an update, even when the caller also supplies a signal
	void fixed({ n: 1 }, options);
	void fixed({ n: 1 }, { signal: options.signal });

	defineEpicenter({
		actions: { counter: { fixed } },
	});

	const loose = defineAction({
		description: 'A name that is any string',
		input: {},
		run: () => Err({ name: 'Loose' as string, message: 'x' }),
	});
	defineEpicenter({
		// @ts-expect-error: a loose name would make every name a UI sees a string.
		actions: { counter: { loose } },
	});

	defineAction({
		description: 'A cause cannot cross JSON',
		input: {},
		run: () =>
			// @ts-expect-error: an Error as cause arrives as {}.
			Err({ name: 'Broke' as const, message: 'x', cause: new Error('e') }),
	});
}

test('omitted fields define a closed empty input; optional inputs default to an empty object', async () => {
	const lookup = defineAction({
		description: 'Find a match',
		run: (input) => Ok(Object.keys(input)),
	});
	if (false) {
		// @ts-expect-error An omitted input accepts no keys.
		await lookup({ extra: true });
	}
	expect(lookup.input).toMatchObject({
		additionalProperties: false,
	});
	expect(await lookup()).toEqual(Ok([]));
	const page = defineAction({
		description: 'Read a page',
		input: { limit: Type.Optional(field.integer()) },
		run: ({ limit = 10 }) => Ok(limit),
	});
	expectTypeOf<Static<typeof page.input>>().toEqualTypeOf<{ limit?: number }>();
	expect(await page()).toEqual(Ok(10));
	expect(await page({ limit: 3 })).toEqual(Ok(3));
});
