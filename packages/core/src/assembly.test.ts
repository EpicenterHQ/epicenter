import { expect, expectTypeOf, test } from 'bun:test';
import { join } from 'node:path';

import type { HTMLBundle } from 'bun';

import type { Client } from './browser.js';
import { programOf } from './command/program.js';
import {
	type ActionAddress,
	defineAction,
	defineEpicenter,
	field,
	Ok,
} from './index.js';

const page = {
	index: join(import.meta.dir, 'apps/page/index.html'),
} as unknown as HTMLBundle;

const get = defineAction({
	description: 'Find a task',
	input: { id: field.text() },
	run: ({ id }) => Ok(id),
});
const list = defineAction({
	description: 'List tasks',
	input: {},
	run: () => Ok([]),
});
const actions = {
	tasks: { description: 'Current tasks', actions: { get, list } },
	archive: { get },
};
const cron = '0 8 * * *';

test('pages and action groups register independently under the same or different names', () => {
	const home = defineEpicenter({
		origin: 'https://studio.example.com:4747',
		actions,
		ui: { '/tasks': page, '/dashboard': page },
		schedules: {
			morning: { cron, action: 'archive.get', input: { id: 'a' } },
			evening: { cron, action: 'tasks.list' },
		},
		fetch: () => undefined,
	});
	expectTypeOf<ActionAddress<typeof home.registrations>>().toEqualTypeOf<
		'tasks.get' | 'tasks.list' | 'archive.get'
	>();
	expectTypeOf<keyof Client<typeof home>>().toEqualTypeOf<
		'tasks' | 'archive'
	>();
	expectTypeOf(home.registrations.tasks.actions.get).toEqualTypeOf<
		typeof get
	>();
	const program = programOf(home, import.meta.dir);
	expect(program.problem).toBeUndefined();
	expect(program.originHostname).toBe('studio.example.com');
	expect(program.apps.tasks?.description).toBe('Current tasks');
	expect(program.ui).toEqual({ '/tasks': page, '/dashboard': page });
	expect(Object.keys(program.apps)).toEqual(['tasks', 'archive']);
	expect(program.schedules?.[0]?.target.key).toEqual(['archive', 'get']);
	expect(typeof program.fetch).toBe('function');
});

test('actions alone give browser clients their exact calls', () => {
	const home = defineEpicenter({ actions });
	expectTypeOf<keyof Client<typeof home>>().toEqualTypeOf<
		'tasks' | 'archive'
	>();
	expectTypeOf<
		Parameters<Client<typeof home>['tasks']['get']>[0]
	>().toEqualTypeOf<{ id: string }>();
	expect(programOf(home, import.meta.dir).problem).toBeUndefined();
});

test('ambiguous mounts and overlaps with reserved routes fail before serving', () => {
	for (const path of [
		'tasks',
		'/tasks/',
		'//example',
		'/a/../b',
		'/x%2fy',
		'/actions',
		'/actions/run',
		'/assets/js',
	]) {
		const home = defineEpicenter({
			actions: {},
			ui: { '/': page, [path]: page },
		});
		expect(programOf(home, import.meta.dir).problem).toContain(
			'Invalid or reserved UI mount',
		);
	}
});

test('a page can be the only entry in a home', () => {
	const home = defineEpicenter({ actions: {}, ui: { '/': page } });
	expectTypeOf<
		ActionAddress<typeof home.registrations>
	>().toEqualTypeOf<never>();
	expect(programOf(home, import.meta.dir).ui?.['/']).toBe(page);
});

test('misspelled options and invalid declarations cannot disappear during registration', () => {
	expect(() =>
		// @ts-expect-error Collections belong to the actions that use them.
		defineEpicenter({ actions, data: {} }),
	).toThrow('Unknown defineEpicenter option: data');
	const typo = { actions, mcpTools: ['tasks.get'] };
	expect(() => defineEpicenter(typo)).toThrow('mcpTools');
	expect(() =>
		// @ts-expect-error An invalid group must not become an empty page.
		defineEpicenter({ actions: { tasks: null }, ui: { '/tasks': page } }),
	).toThrow('actions.tasks');
	// @ts-expect-error Undefined pages must fail validation at load.
	const missing = defineEpicenter({ actions, ui: { '/tasks': undefined } });
	expect(programOf(missing, import.meta.dir).problem).toContain('ui[/tasks]');
	const combined = {
		apps: { tasks: { description: 'Tasks', actions: { list }, ui: page } },
	};
	// @ts-expect-error The actions map is required even for screen-only homes.
	expect(() => defineEpicenter(combined)).toThrow('apps');
	expect(programOf(combined, import.meta.dir).problem).toContain(
		'defineEpicenter',
	);
	const reserved = { serve: { list }, build: { list } };
	// @ts-expect-error The CLI reserves both commands.
	const bad = defineEpicenter({ actions: reserved });
	const problem = programOf(bad, import.meta.dir).problem;
	expect(problem).toContain('name serve');
	expect(problem).toContain('name build');
});

/** Types only. */
export function typed() {
	defineEpicenter({
		actions,
		// @ts-expect-error Only tasks has a list action.
		schedules: { job: { cron, action: 'archive.list' } },
	});
	defineEpicenter({
		actions,
		// @ts-expect-error The get action requires input.
		schedules: { job: { cron, action: 'tasks.get' } },
	});
	const job = { cron, action: 'tasks.get', input: { id: 2 } } as const;
	// @ts-expect-error The get action needs a string id.
	defineEpicenter({ actions, schedules: { job } });
	// @ts-expect-error A mount is an absolute path, not an action name.
	defineEpicenter({ actions, ui: { build: page } });
}

test('retired view handlers cannot silently go unused', () => {
	expect(() =>
		defineEpicenter({
			actions: {},
			// @ts-expect-error The file server no longer takes a renderer.
			view: () => new Response('essay'),
		}),
	).toThrow('Unknown defineEpicenter option: view');
});
