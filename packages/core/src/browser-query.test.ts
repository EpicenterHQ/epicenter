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
import { defineAction } from './action.js';
import { ActionError } from './answer.js';
import { connect } from './browser.js';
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
	const first = new QueryObserver(client, trips.wait.query()).subscribe(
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

/** Types only: these are checked, never run. */
export function typed() {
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
