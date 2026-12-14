import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ok } from 'wellcrafted/result';
import { defineAction } from './action.js';
import { programOf } from './command/program.js';
import { defineEpicenter, mount, schedule } from './epicenter.js';
import { field } from './field.js';

const folder = mkdtempSync(join(tmpdir(), 'epicenter-program-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test('a schedule uses the named action’s input, in TypeScript and at startup', () => {
	const apps = {
		flights: {
			description: 'Flights',
			actions: {
				daily: defineAction({
					description: 'Check due flights',
					input: { recheck: field.boolean({ optional: true }) },
					run: () => Ok(null),
				}),
				get: defineAction({
					description: 'Get a watch by id',
					input: { id: field.text() },
					run: () => Ok(null),
				}),
			},
		},
	};
	const cron = '0 8 * * *';
	const schedules = {
		morning: { cron, action: ['flights', 'daily'], input: {} },
	} as const;
	expect(
		programOf(defineEpicenter({ apps, schedules }), folder).problem,
	).toBeUndefined();
	expect(
		programOf(
			defineEpicenter({
				apps,
				schedules: {
					// @ts-expect-error Action names come from apps.
					morning: { cron, action: ['flights', 'daliy'], input: {} },
				},
			}),
			folder,
		).problem,
	).toContain('there is no action flights daliy');
	expect(
		programOf(
			defineEpicenter({
				apps,
				schedules: {
					morning: {
						cron,
						action: ['flights', 'daily'],
						// @ts-expect-error The named action expects a boolean recheck.
						input: { recheck: 'yes' },
					},
				},
			}),
			folder,
		).problem,
	).toContain('recheck');
	expect(
		programOf(
			defineEpicenter({
				apps,
				schedules: {
					// @ts-expect-error The other action requires an id.
					morning: { cron, action: ['flights', 'get'], input: {} },
				},
			}),
			folder,
		).problem,
	).toContain('id is needed');
});

test('mount preserves the call and gives a shared definition a key per address', async () => {
	const shared = defineAction({
		description: 'Read one',
		mcp: false,
		input: { id: field.text() },
		run({ id }, update: (value: string) => void, signal) {
			update(id);
			return Ok({ id, cancelled: signal.aborted });
		},
	});
	const source = { description: 'Inbox', actions: { 'get-one': shared } };
	const mail = mount('mail', source);
	const other = mount('other', source);
	const read = mail.actions['get-one'];
	const key: readonly ['mail', 'get-one'] = read.key;
	expect(key).toEqual(['mail', 'get-one']);
	expect(Object.isFrozen(key)).toBe(true);
	expect(Object.isFrozen(read)).toBe(true);
	expect(other.actions['get-one'].key).toEqual(['other', 'get-one']);
	expect('key' in shared).toBe(false);
	expect(read.input).toBe(shared.input);
	expect(read.description).toBe(shared.description);
	expect(read.mcp).toBe(false);
	const seen: string[] = [];
	const result = await read(
		{ id: 'abc' },
		{
			signal: AbortSignal.abort(),
			onUpdate: (value) => seen.push(value),
		},
	);
	expect(result.data).toEqual({ id: 'abc', cancelled: true });
	expect(seen).toEqual(['abc']);
	expect(() => mount('other', mail)).toThrow('Already mounted');
	expect(programOf({ apps: { other: mail } }, folder).problem).toContain(
		'mounted key',
	);
	const apps = { mail, other };
	const cron = '0 8 * * *';
	const schedules = {
		morning: { cron, action: read.key, input: { id: 'abc' } },
	};
	expect(
		programOf(defineEpicenter({ apps, schedules }), folder).problem,
	).toBeUndefined();
	defineEpicenter({
		apps,
		schedules: {
			// @ts-expect-error A reference keeps the required id.
			morning: { cron, action: read.key, input: {} },
		},
	});
});

test('group keys name apps once and a schedule must refer to this home even on a non-host', () => {
	const description = 'Inbox';
	const search = defineAction({
		description,
		input: { term: field.text() },
		run: ({ term }) => Ok(term),
	});
	const clear = defineAction({ description, input: {}, run: () => Ok(null) });
	const inbox = { description, actions: { ...{ search }, 'clear-all': clear } };
	const sources = mount({ personal: inbox });
	const apps = mount(sources, { work: inbox });
	expect(apps.personal.actions.search).toBe(sources.personal.actions.search);
	expect(apps.work.actions.search).not.toBe(sources.personal.actions.search);
	expect(() => {
		// @ts-expect-error A second group cannot replace a previously mounted app.
		mount(sources, { personal: inbox });
	}).toThrow('Duplicate app');
	// @ts-expect-error Only a mounted group may supply existing callables.
	mount({ personal: inbox }, { work: inbox });
	const cron = '0 8 * * *';
	const clearAll = apps.work.actions['clear-all'];
	const cleanup = schedule(cron, clearAll);
	expect(cleanup).toEqual(schedule(cron, clearAll, {}));
	expect(cleanup.input).toEqual({});
	// @ts-expect-error A required search term cannot be omitted.
	schedule(cron, apps.personal.actions.search);
	const key: readonly ['work', 'clear-all'] = cleanup.action;
	expect(key).toEqual(['work', 'clear-all']);
	const morning = schedule(cron, apps.personal.actions.search, {
		term: 'hello',
	});
	const home = defineEpicenter({ apps, schedules: { cleanup, morning } });
	expect(programOf(home, folder).problem).toBeUndefined();
	// @ts-expect-error The required field cannot come from another action.
	schedule(cron, apps.personal.actions.search, {});
	// @ts-expect-error This action accepts no fields.
	schedule(cron, clearAll, { term: 'hello' });
	// @ts-expect-error An unmounted callable has no address.
	schedule(cron, search, { term: 'hello' });
	const other = mount({ personal: inbox });
	const wrong = schedule(cron, other.personal.actions.search, {
		term: 'hello',
	});
	for (const runSharedJobs of [true, false]) {
		const program = defineEpicenter({
			apps,
			schedules: { wrong },
			installation: { runSharedJobs },
		});
		expect(programOf(program, folder).problem).toContain(
			'not the registered personal.search',
		);
	}
});

test('an optional schedule input defaults to an empty object and accepts overrides', () => {
	const daily = defineAction({
		description: 'Daily report',
		input: { city: field.text({ optional: true }) },
		run: ({ city }) => Ok(city ?? null),
	});
	const { flights } = mount({
		flights: { description: 'Flights', actions: { daily } },
	});
	const cron = '0 8 * * *';
	expect(schedule(cron, flights.actions.daily).input).toEqual({});
	expect(
		schedule(cron, flights.actions.daily, { city: 'Tokyo' }).input,
	).toEqual({ city: 'Tokyo' });
	// @ts-expect-error An optional field still has its declared type.
	schedule(cron, flights.actions.daily, { city: 42 });
});

test('one key names both the constructed app and its scheduled action', async () => {
	const seen: string[] = [];
	const make = (name: string) => {
		seen.push(name);
		return {
			description: name,
			actions: {
				read: defineAction({
					description: 'Read one',
					input: { id: field.text() },
					run: ({ id }) => Ok({ name, id }),
				}),
			},
		};
	};
	const base = mount({
		mail: (name) => {
			const literal: 'mail' = name;
			return make(literal);
		},
		plain: { description: 'Plain', actions: {} },
	});
	const apps = mount(base, {
		work: (name) => {
			const literal: 'work' = name;
			return make(literal);
		},
	});
	expect(seen).toEqual(['mail', 'work']);
	expect(apps.mail.actions.read).toBe(base.mail.actions.read);
	const key: readonly ['work', 'read'] = apps.work.actions.read.key;
	expect(key).toEqual(['work', 'read']);
	expect(await apps.work.actions.read({ id: '1' })).toEqual(
		Ok({ name: 'work', id: '1' }),
	);
	// @ts-expect-error work requires an id as well
	schedule('0 8 * * *', apps.work.actions.read, {});
	const daily = schedule('0 8 * * *', apps.mail.actions.read, { id: '1' });
	expect(
		programOf(defineEpicenter({ apps, schedules: { daily } }), folder).problem,
	).toBeUndefined();
	// @ts-expect-error The factory preserves the required input.
	schedule('0 8 * * *', apps.mail.actions.read, {});
	expect(() => mount('invalid name', make)).toThrow('Invalid app name');
	expect(() => mount('then', make)).toThrow('Invalid app name');
	expect(() => {
		// @ts-expect-error A duplicate fails before its constructor runs.
		mount(base, { mail: make });
	}).toThrow('Duplicate app');
	expect(seen).toEqual(['mail', 'work']);
	const single = mount('personal', (name) => {
		const literal: 'personal' = name;
		return make(literal);
	});
	expect(single.actions.read.key).toEqual(['personal', 'read']);
	expect(seen).toEqual(['mail', 'work', 'personal']);
});

test('a callable app with actions is still an app', () => {
	const app = Object.assign(
		() => {
			throw new Error('not a factory');
		},
		{
			description: 'Demo',
			actions: {
				check: defineAction({
					description: 'Check',
					input: {},
					run: () => Ok(null),
				}),
			},
		},
	);
	expect(mount({ demo: app }).demo.actions.check.key).toEqual([
		'demo',
		'check',
	]);
	expect(mount('demo', app).actions.check.key).toEqual(['demo', 'check']);
});
