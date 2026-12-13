import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ok } from 'wellcrafted/result';
import { defineAction } from './action.js';
import { programOf } from './command/program.js';
import { defineEpicenter, mount } from './epicenter.js';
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
