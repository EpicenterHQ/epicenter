import { afterAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Type } from 'typebox';
import { Err, Ok } from 'wellcrafted/result';

import { defineAction, type Update } from './action.js';
import { ActionError } from './answer.js';
import { connect, query } from './browser.js';
import { programOf } from './command/program.js';
import { createHandler } from './command/serve.js';
import { defineData } from './data.js';
import { defineEpicenter } from './epicenter.js';
import { field } from './field.js';

/** A home's epicenter.ts, as one module would write it. */
const folder = await mkdtemp(join(tmpdir(), 'epicenter-client-'));
await mkdir(join(folder, 'data/watches'), { recursive: true });
const data = defineData(folder, {
	watches: {
		description: 'trip idea',
		fields: { to: field.text(), nights: Type.Optional(field.integer()) },
	},
});

type Data = typeof data;

function flights({ watches }: Data) {
	const idea = defineAction({
		description: 'One trip idea',
		input: { id: field.text() },
		async run({ id }) {
			const { data: found, error } = await watches.get(id);
			if (error) return Err(error);
			if (!found) return ActionError.Missing({ path: `data/watches/${id}.md` });
			// @ts-expect-error: watches has no field price, so typecheck fails.
			void found.fields.price;
			return Ok({ to: found.fields.to, nights: found.fields.nights });
		},
	});
	const add = defineAction({
		description: 'Add a trip idea',
		input: { id: field.text(), to: field.text() },
		async run({ id, to }, update: Update<{ step: string }>) {
			update({ step: 'writing' });
			const saved = await watches.write(id, {
				base: null,
				next: { fields: { to }, body: '' },
			});
			return saved.error ? Err(saved.error) : Ok({ id, to });
		},
	});
	const inspect = defineAction({
		description: 'Inspect a recording',
		input: {
			audio: Type.Optional(field.blob()),
			files: Type.Optional(field.files({ maxItems: 2, maxBytes: 8 })),
			title: field.text(),
		},
		async run({ audio, title, files }) {
			return Ok({
				size: audio?.size,
				type: audio?.type,
				title,
				...(files && {
					files: await Promise.all(
						files.map(async (f) => [f.name, await f.text()]),
					),
				}),
			});
		},
	});
	return { description: 'Trip ideas', actions: { idea, add, inspect } };
}

const home = defineEpicenter({ actions: { flights: flights(data) } });

const server = Bun.serve({
	hostname: '127.0.0.1',
	port: 0,
	fetch: createHandler({ folder, port: 0 }, programOf(home, folder)),
});
afterAll(async () => {
	await server.stop(true);
	await rm(folder, { recursive: true, force: true });
});

const epicenter = connect<typeof home>({ url: server.url.href });

test('a UI calls an action by property, hearing its updates, and gets a Result', async () => {
	const steps: string[] = [];
	const added = await epicenter.flights.add(
		{ id: 'tokyo', to: 'Tokyo' },
		{
			signal: new AbortController().signal,
			onUpdate: ({ step }) => steps.push(step),
		},
	);
	expect(steps).toEqual(['writing']);
	expect(added.data?.to).toBe('Tokyo');
	const idea = await epicenter.flights.idea({ id: 'tokyo' });
	expect(idea).toEqual(Ok({ to: 'Tokyo', nights: undefined }));
	// JSON drops the undefined field, which a UI reads the same way.
	expect(idea.data && Object.hasOwn(idea.data, 'nights')).toBe(false);
	const missing = await epicenter.flights.idea({ id: 'osaka' });
	expect(missing.error?.name).toBe('Missing');
});

test('serve refusing the input reaches the UI as NotStarted', async () => {
	// @ts-expect-error: idea needs an id.
	const refused = await epicenter.flights.idea({});
	expect(refused.error?.name).toBe('NotStarted');
});

test('an input JSON cannot carry is NotStarted, and the call does not throw', async () => {
	const answer = await epicenter.flights.idea({ id: 1n } as never);
	expect(answer.error?.name).toBe('NotStarted');
	expect(answer.error?.message).toStartWith('The input is not JSON');
});

test('the client and its apps are never thenable, so awaiting them is safe', async () => {
	expect((epicenter as unknown as { then?: unknown }).then).toBeUndefined();
	expect(
		(epicenter.flights as unknown as { then?: unknown }).then,
	).toBeUndefined();
	expect(await epicenter).toBe(epicenter);
	expect(await epicenter.flights).toBe(epicenter.flights);
});

test('nothing listening is NotStarted', async () => {
	const nowhere = connect<typeof home>({ url: 'http://127.0.0.1:9/' });
	expect((await nowhere.flights.idea({ id: 'x' })).error?.name).toBe(
		'NotStarted',
	);
});

/** Types only: these calls are checked, never run. */
export function typed() {
	// @ts-expect-error: there is no app named trains.
	void epicenter.trains;
	// @ts-expect-error: flights has no action named delete.
	void epicenter.flights.delete;
	// @ts-expect-error: to is text.
	void epicenter.flights.add({ id: 'x', to: 3 });
	void epicenter.flights.idea({ id: 'x' }).then(({ data, error }) => {
		if (error) {
			const name:
				| 'ReadFailed'
				| 'InvalidRecord'
				| 'NeedsConnection'
				| 'AccessDenied'
				| 'Aborted'
				| 'Refused'
				| 'InvalidDocumentName'
				| 'Missing'
				| 'NotStarted'
				| 'Threw'
				| 'Unreachable' = error.name;
			return name;
		}
		const nights: number | undefined = data.nights;
		return nights;
	});
	defineAction({
		description: 'Returns nothing as undefined',
		input: {},
		// @ts-expect-error: return null for nothing; undefined would arrive as null.
		run: () => Ok(undefined),
	});
	defineAction({
		description: 'An array JSON would change',
		input: {},
		// @ts-expect-error: an array holds no undefined.
		run: () => Ok([1, undefined]),
	});
}

test('a UI passes a Blob or omits it alongside ordinary fields', async () => {
	const title = '旅行';
	expect(await epicenter.flights.inspect({ title })).toMatchObject(
		Ok({ title }),
	);
	const audio = new Blob(['abc'], { type: 'audio/webm;codecs=opus' });
	expect(() => query(epicenter.flights.inspect, { audio, title })).toThrow(
		'query keys',
	);
	expect(await epicenter.flights.inspect({ audio, title })).toEqual(
		Ok({ title, type: audio.type, size: 3 }),
	);
});

test('a UI can send a recording alongside named files and typed fields', async () => {
	const input = { title: 'List', files: [new File(['OK'], 'note.txt')] };
	expect(() => query(epicenter.flights.inspect, input)).toThrow('query keys');
	const result = await epicenter.flights.inspect({
		...input,
		audio: new Blob(['x']),
	});
	expect(result.data).toEqual({
		title: 'List',
		size: 1,
		type: '',
		files: [['note.txt', 'OK']],
	});
});
