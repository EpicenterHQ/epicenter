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
		actions,
		apps: { tasks: page, dashboard: page },

		mcp: ['tasks.get'],
		schedules: {
			morning: { cron, action: 'archive.get', input: { id: 'a' } },
			evening: { cron, action: 'tasks.list' },
		},
		data: {},
	});
	expectTypeOf<ActionAddress<typeof home.registrations>>().toEqualTypeOf<
		'tasks.get' | 'tasks.list' | 'archive.get'
	>();
	expectTypeOf<keyof Client<typeof home>['dashboard']>().toEqualTypeOf<never>();
	expectTypeOf(home.registrations.tasks.actions.get).toEqualTypeOf<
		typeof get
	>();
	const program = programOf(home, import.meta.dir);
	expect(program.problem).toBeUndefined();
	expect(program.apps.tasks?.description).toBe('Current tasks');
	expect(program.apps.tasks?.ui).toBe(page);
	expect(program.apps.dashboard).toEqual({
		description: 'dashboard',
		actions: {},
		ui: page,
	});
	expect(program.apps.archive?.description).toBe('archive');
	expect(program.apps.archive?.ui).toBeUndefined();
	expect([...program.mcp.keys()]).toEqual(['tasks_get']);
	expect(program.schedules?.[0]?.target.key).toEqual(['archive', 'get']);
	expect(program.data).toEqual({});
});

test('actions alone give browser clients their exact calls and grant no tools by default', () => {
	const home = defineEpicenter({ actions });
	expectTypeOf<keyof Client<typeof home>>().toEqualTypeOf<
		'tasks' | 'archive'
	>();
	expectTypeOf<
		Parameters<Client<typeof home>['tasks']['get']>[0]
	>().toEqualTypeOf<{ id: string }>();
	expect(programOf(home, import.meta.dir).mcp.size).toBe(0);
});

test('a page can be the only entry in a home', () => {
	const home = defineEpicenter({ actions: {}, apps: { dashboard: page } });
	expectTypeOf<
		ActionAddress<typeof home.registrations>
	>().toEqualTypeOf<never>();
	expect(programOf(home, import.meta.dir).apps.dashboard?.ui).toBe(page);
});

test('misspelled options and invalid declarations cannot disappear during registration', () => {
	const typo = { actions, mcpTools: ['tasks.get'] };
	expect(() => defineEpicenter(typo)).toThrow('mcpTools');
	expect(() =>
		// @ts-expect-error An invalid group must not become an empty page.
		defineEpicenter({ actions: { tasks: null }, apps: { tasks: page } }),
	).toThrow('actions.tasks');
	expect(() =>
		// @ts-expect-error A declared page must not disappear if the import is missing.
		defineEpicenter({ actions, apps: { tasks: undefined } }),
	).toThrow('apps.tasks');
	const combined = {
		apps: { tasks: { description: 'Tasks', actions: { list }, ui: page } },
	};
	// @ts-expect-error The actions map is required even for screen-only homes.
	expect(() => defineEpicenter(combined)).toThrow('actions');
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

test('serve validates MCP grants against the named groups', () => {
	const home = defineEpicenter({
		actions,
		apps: { demo: page },
		// @ts-expect-error Pages do not inherit actions from other groups.
		mcp: ['demo.get'],
	});
	expect(programOf(home, import.meta.dir).problem).toContain(
		'Unknown MCP tool: demo.get',
	);
});

/** Types only. */
export function typed() {
	// @ts-expect-error Unknown actions cannot be granted.
	defineEpicenter({ actions, mcp: ['tasks.missing'] });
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
	// @ts-expect-error The CLI reserves this name for its build command.
	defineEpicenter({ actions, apps: { build: page } });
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
