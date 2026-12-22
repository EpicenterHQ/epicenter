import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Type } from 'typebox';
import { Ok } from 'wellcrafted/result';

import { defineAction } from './action.js';
import { programOf } from './command/program.js';
import { defineEpicenter } from './epicenter.js';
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
					input: { recheck: Type.Optional(field.boolean()) },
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
		morning: { cron, action: 'flights.daily' },
	} as const;
	expect(
		programOf(defineEpicenter({ actions: apps, schedules }), folder).problem,
	).toBeUndefined();
	expect(
		programOf(
			defineEpicenter({
				actions: apps,
				schedules: {
					// @ts-expect-error Action names come from apps.
					morning: { cron, action: 'flights.daliy', input: {} },
				},
			}),
			folder,
		).problem,
	).toContain('there is no action flights daliy');
	expect(
		programOf(
			defineEpicenter({
				actions: apps,
				schedules: {
					morning: {
						cron,
						action: 'flights.daily',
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
				actions: apps,
				schedules: {
					// @ts-expect-error The other action requires an id.
					morning: { cron, action: 'flights.get', input: {} },
				},
			}),
			folder,
		).problem,
	).toContain('id is needed');
});

test('an address selects a registration even when two apps share an action', () => {
	const run = defineAction({
		description: 'Run',
		input: {},
		run: () => Ok(null),
	});
	const app = { description: 'Inbox', actions: { run } };
	const apps = { work: app, personal: app };
	const tick = { cron: '* * * * *', action: 'work.run' } as const;
	const program = programOf(
		defineEpicenter({ actions: apps, schedules: { tick } }),
		folder,
	);
	expect(program.schedules?.[0]?.target.key).toEqual(['work', 'run']);
	expect(program.schedules?.[0]?.inputJson).toBe('{}');
	for (const invalid of [
		{ ...tick, target: run },
		{ ...tick, action: ['work', 'run'] },
		{ ...tick, action: 'work.run.extra' },
	]) {
		expect(
			programOf({ registrations: apps, schedules: { tick: invalid } }, folder)
				.problem,
		).toContain('schedules.tick');
	}
	defineEpicenter({
		actions: apps,
		schedules: {
			// @ts-expect-error An empty action accepts no fields.
			tick: { ...tick, input: { unexpected: true } },
		},
	});
});
