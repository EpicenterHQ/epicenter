import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	CancelledError,
	QueryClient,
	QueryObserver,
} from '@tanstack/query-core';
import { resultMutations, runMutation, runQuery } from 'wellcrafted/query';
import { Err, Ok } from 'wellcrafted/result';
import { defineAction, type Update } from './action.js';
import { ActionError } from './answer.js';
import { connect, mutation, query } from './browser.js';
import { programOf } from './command/program.js';
import { createHandler } from './command/serve.js';
import { defineData } from './data.js';
import { defineEpicenter } from './epicenter.js';
import { field } from './field.js';

const folder = await mkdtemp(join(tmpdir(), 'epicenter-query-'));
const data = defineData(folder, {
	watches: {
		description: 'trip idea',
		fields: { to: field.text(), nights: field.integer({ optional: true }) },
	},
});

const listening = Promise.withResolvers<AbortSignal>();
const stopped = Promise.withResolvers<void>();

function flights({ watches }: typeof data) {
	return {
		description: 'Trip ideas',
		actions: {
			search: defineAction({
				description: 'Report progress for one trip',
				input: { id: field.text() },
				async run({ id }, update: Update<string>) {
					update(id);
					return Ok({ id });
				},
			}),
			wait: defineAction({
				description: 'Stay until the caller leaves',
				input: {},
				async run(_, _update, signal) {
					listening.resolve(signal);
					signal.addEventListener('abort', () => stopped.resolve(), {
						once: true,
					});
					await stopped.promise;
					return Ok(null);
				},
			}),
			idea: defineAction({
				description: 'One trip idea',
				input: { id: field.text() },
				async run({ id }) {
					const { data: found, error } = await watches.get(id);
					if (error) return Err(error);
					if (!found)
						return ActionError.Missing({ path: `data/watches/${id}.md` });
					return Ok({ to: found.to, nights: found.nights });
				},
			}),
			count: defineAction({
				description: 'How many trip ideas there are',
				input: { to: field.text({ optional: true }) },
				run: async () => Ok(0),
			}),
			'add-idea': defineAction({
				description: 'Add a trip idea',
				input: { id: field.text(), to: field.text() },
				run: ({ id, to }) => watches.create(id, { to }),
			}),
		},
	};
}

const home = defineEpicenter({ apps: { flights: flights(data) } });
const server = Bun.serve({
	hostname: '127.0.0.1',
	port: 0,
	fetch: createHandler({ folder, port: 0 }, programOf(home, folder)),
});
afterAll(async () => {
	await server.stop(true);
	await rm(folder, { recursive: true, force: true });
});

const trips = connect<typeof home>({ url: server.url.href }).flights;

test('only the last observer leaving cancels a shared read on serve', async () => {
	const client = new QueryClient();
	const first = new QueryObserver(client, query(trips.wait)).subscribe(
		() => {},
	);
	const second = new QueryObserver(client, trips.wait.query()).subscribe(
		() => {},
	);
	const signal = await listening.promise;
	first();
	expect(signal.aborted).toBe(false);
	second();
	await stopped.promise;
	expect(signal.aborted).toBe(true);
	expect(client.getQueryData(trips.wait.query().queryKey)).toBeUndefined();
});

test('a custom page read can pass its signal without a second query cache', async () => {
	const result = await trips.count({}, { signal: AbortSignal.abort() });
	expect(result.error?.name).toBe('Unreachable');
});

test('keys are the app and action names as defined, then the input', () => {
	expect(trips.idea.key).toEqual(['flights', 'idea']);
	expect([...trips.idea.query({ id: 'tokyo' }).queryKey]).toEqual([
		'flights',
		'idea',
		[{ id: 'tokyo' }],
	]);
	expect(trips['add-idea'].mutation.mutationKey).toEqual([
		'flights',
		'add-idea',
	]);
	// A left-out input is sent as {}, so it is cached as {} too.
	expect(trips.count.query().queryKey).toEqual(trips.count.query({}).queryKey);
	expect(trips.idea).toBe(trips.idea);
});

test('a mutation runs the action, a query reads it, and an action error reaches the error channel', async () => {
	const client = new QueryClient();
	const added = await runMutation(client, trips['add-idea'].mutation, {
		id: 'tokyo',
		to: 'Tokyo',
	});
	expect(added.error).toBeNull();
	const idea = await runQuery(client, trips.idea.query({ id: 'tokyo' }));
	expect(idea.data).toEqual({ to: 'Tokyo', nights: undefined });
	expect(
		client.getQueryData(trips.idea.query({ id: 'tokyo' }).queryKey)?.to,
	).toBe('Tokyo');
	const missing = await runQuery(client, {
		...trips.idea.query({ id: 'osaka' }),
		retry: false,
	});
	expect(missing.error?.name).toBe('Missing');
});

test('each action is still the plain call, and the client is never thenable', async () => {
	expect(await trips.idea({ id: 'tokyo' })).toEqual(
		Ok({ to: 'Tokyo', nights: undefined }),
	);
	expect((trips as unknown as { then?: unknown }).then).toBeUndefined();
	expect(await trips).toBe(trips);
});

test('independent mutation listeners share a key and receive only their own updates', async () => {
	const client = new QueryClient();
	const run = async (id: string) => {
		const pieces: string[] = [];
		const options = mutation(trips.search, {
			onUpdate: (piece) => pieces.push(piece),
		});
		expect(options.mutationKey).toBe(trips.search.key);
		const answer = await runMutation(client, options, { id });
		expect(answer.data?.id).toBe(id);
		expect(pieces).toEqual([id]);
	};
	await Promise.all([run('a'), run('b')]);
	expect(
		client
			.getMutationCache()
			.getAll()
			.map((m) => m.state.variables),
	).toEqual([{ id: 'a' }, { id: 'b' }]);
	client.clear();
});

test('standalone adapters agree with the shortcuts', async () => {
	expect(query(trips.count).queryKey).toEqual(trips.count.query({}).queryKey);
	expect(mutation(trips.idea).mutationKey).toBe(trips.idea.key);
	const client = new QueryClient();
	const missing = await runMutation(client, mutation(trips.idea), {
		id: 'missing',
	});
	expect(missing.error?.name).toBe('Missing');
	const stopped = await runMutation(
		client,
		mutation(trips.count, { signal: AbortSignal.abort() }),
		{},
	);
	expect(stopped.error?.name).toBe('Unreachable');
	client.clear();
});

test('choosing between actions with one signature preserves the selected key', () => {
	const { other } = connect<{ apps: { other: typeof home.apps.flights } }>();
	const choose = (which: boolean) => (which ? trips.count : other.count);
	for (const which of [true, false]) {
		const action = choose(which);
		const key: readonly ['flights', 'count'] | readonly ['other', 'count'] =
			mutation(action).mutationKey;
		expect(key).toBe(action.key);
		expect([...query(action).queryKey]).toEqual([...action.key, [{}]]);
	}
});

/** Types only: these are checked, never run. */
export function typed() {
	const key: readonly ['flights', 'search'] = mutation(
		trips.search,
	).mutationKey;
	void key;
	void runQuery(new QueryClient(), query(trips.idea, { id: 'test' })).then(
		({ error }) => {
			if (!error || error instanceof CancelledError) return;
			const name:
				| 'Misfit'
				| 'Missing'
				| 'NotStarted'
				| 'Threw'
				| 'Unreachable' = error.name;
			return name;
		},
	);
	const countMutation: typeof trips.count.mutation = mutation(trips.count);
	const countQuery: ReturnType<typeof trips.count.query> = query(trips.count);
	void [countMutation, countQuery];
	const options = { signal: new AbortController().signal, onUpdate: () => {} };
	// @ts-expect-error a signal does not make count report progress
	mutation(trips.count, options);
	// @ts-expect-error count has no updates
	mutation(trips.count, { onUpdate: () => {} });
	// @ts-expect-error search sends text
	mutation(trips.search, { onUpdate: (piece: number) => piece });
	// @ts-expect-error idea needs an id
	query(trips.idea);
	// @ts-expect-error idea needs a text id
	query(trips.idea, { id: 2 });
	// @ts-expect-error search needs a text id
	void runMutation(new QueryClient(), mutation(trips.search), { id: 5 });
	resultMutations(['flights'], { add: trips['add-idea'] });
	// @ts-expect-error: count sends no updates.
	void trips.count({}, { onUpdate: () => {} });
	// @ts-expect-error: idea needs an id.
	trips.idea.query({});
	// @ts-expect-error: the name is the action's own, not a camelCase alias.
	trips.addIdea;
	const client = new QueryClient();
	// @ts-expect-error: to is text.
	void runMutation(client, trips['add-idea'].mutation, { id: 'x', to: 3 });
	void runQuery(client, trips.idea.query({ id: 'x' })).then(({ error }) => {
		if (!error || error instanceof CancelledError) return;
		// The action's own errors and the platform's, by name, as a plain call types them.
		const name: 'Misfit' | 'Missing' | 'NotStarted' | 'Threw' | 'Unreachable' =
			error.name;
		return name;
	});
}
