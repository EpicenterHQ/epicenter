import { expect, expectTypeOf, test } from 'bun:test';
import { join } from 'node:path';

import type { HTMLBundle } from 'bun';

import { type Client, connect } from './browser.js';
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
	run: () => Ok([]),
});
const actions = {
	tasks: { get, list },
	archive: { get },
};
const cron = '0 8 * * *';

test('pages and action groups register independently under the same or different names', () => {
	const home = defineEpicenter({
		origin: 'https://studio.example.com:4747',
		actions,
		apps: { '/tasks': page, '/dashboard': page },
		schedules: {
			morning: { cron, action: 'archive.get', input: { id: 'a' } },
			evening: { cron, action: 'tasks.list' },
		},
		fetch: () => undefined,
	});
	expectTypeOf<ActionAddress<typeof home.actions>>().toEqualTypeOf<
		'tasks.get' | 'tasks.list' | 'archive.get'
	>();
	expectTypeOf<keyof Client<typeof home>>().toEqualTypeOf<
		'tasks' | 'archive'
	>();
	expectTypeOf(home.actions.tasks.get).toEqualTypeOf<typeof get>();
	const program = programOf(home, import.meta.dir);
	expect(program.problem).toBeUndefined();
	expect(program.originHostname).toBe('studio.example.com');
	expect(program.apps['/tasks']).toBe(page);
	expect(program.apps['/dashboard']).toBe(page);
	expect(Object.keys(program.actions)).toEqual(['tasks', 'archive']);
	expect(program.apps['/archive']).toBeUndefined();
	expect(program.schedules?.[0]?.target.key).toEqual(['archive', 'get']);
	expect(typeof program.fetch).toBe('function');
});

test('a namespace getter is read once, not again when serve builds discovery', () => {
	let reads = 0;
	const home = defineEpicenter({
		actions: {
			tasks: {
				get list() {
					reads++;
					return list;
				},
			},
		},
	});
	expect(programOf(home, import.meta.dir).actions.tasks?.list?.run).toBe(list);
	expect(reads).toBe(1);
});

test('namespace descriptions are invalid but description is a valid action name', () => {
	expect(() =>
		defineEpicenter({
			// @ts-expect-error Publish only actions, not a described group.
			actions: { tasks: { description: 'Tasks', actions: { list } } },
		}),
	).toThrow('actions.tasks');
	const home = defineEpicenter({
		actions: { tasks: { description: list } },
		apps: { '/build': page },
	});
	const program = programOf(home, import.meta.dir);
	expect(program.actions.tasks?.description?.run).toBe(list);
	expect(program.apps['/build']).toBe(page);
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

test('a page can be the only entry in a home', () => {
	const home = defineEpicenter({ actions: {}, apps: { '/dashboard': page } });
	expectTypeOf<ActionAddress<typeof home.actions>>().toEqualTypeOf<never>();
	expect(programOf(home, import.meta.dir).apps['/dashboard']).toBe(page);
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
		defineEpicenter({ actions: { tasks: null }, apps: { '/tasks': page } }),
	).toThrow('actions.tasks');
	expect(() =>
		// @ts-expect-error A declared page must not disappear if the import is missing.
		defineEpicenter({ actions, apps: { tasks: undefined } }),
	).toThrow('apps.tasks');
	expect(() =>
		// @ts-expect-error The old ui option must not silently drop pages.
		defineEpicenter({ actions, ui: { '/tasks': page } }),
	).toThrow('Unknown defineEpicenter option: ui');
	// An older SDK may already have accepted the old key before serve loads it.
	expect(
		programOf({ actions, ui: { '/tasks': page } }, import.meta.dir).problem,
	).toContain('Rename ui to apps');
	const combined = { apps: { '/tasks': page } };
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

/** Types only. */
export function typed() {
	const home = defineEpicenter({ actions });
	const client = connect<typeof home>();
	void client.tasks.list();
	void list();
	// @ts-expect-error Omitting input declares no fields, not an arbitrary payload.
	void client.tasks.list({ extra: true });
	// @ts-expect-error A direct call has the same input shape.
	void list({ extra: true });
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
