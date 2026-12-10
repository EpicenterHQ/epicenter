import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Type } from 'typebox';
import { Ok } from 'wellcrafted/result';
import { defineAction } from '../action.js';
import { defineEpicenter } from '../epicenter.js';
import { field } from '../field.js';
import { programOf } from './program.js';

const folder = mkdtempSync(join(tmpdir(), 'epicenter-program-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** What serve refuses in `exported`, one sentence each. */
const problemsOf = (exported: unknown) =>
	programOf(exported, folder).problem?.split('\n') ?? [];

const count = defineAction({
	description: 'Count to a number',
	input: { to: field.integer({ min: 1 }) },
	run: ({ to }) => Ok(to),
});

test('serve refuses an apps object missing, and names that are not names', () => {
	const app = { description: 'Counts', actions: { count } };
	expect(problemsOf(defineEpicenter({ apps: { counter: app } }))).toEqual([]);
	expect(problemsOf({ counter: app })).toEqual([
		'epicenter.ts must default-export defineEpicenter({ apps })',
	]);
	expect(
		problemsOf({
			apps: {
				Counter: app,
				counter: { description: 'Counts', actions: { do_it: count } },
			},
		}),
	).toEqual([
		'The app name "Counter" must be lowercase letters, digits and dashes, starting with a letter',
		'apps.counter has the action "do_it", which must be lowercase letters, digits and dashes, starting with a letter',
	]);
});

test('serve refuses an app that is not one, an action not made by defineAction, and a schema that does not compile', () => {
	const odd = defineAction({
		description: 'Has a raw pattern that is not a regular expression',
		input: { code: Type.String({ pattern: '[' }) },
		run: () => Ok(null),
	});
	const problems = problemsOf({
		apps: {
			// The app function, not what it returns: a common slip.
			flights: () => ({ description: 'Flights', actions: {} }),
			counter: { description: 'Counts', actions: { count, odd, plain: {} } },
		},
	});
	expect(problems).toHaveLength(3);
	expect(problems[0]).toBe(
		'apps.flights must be what its app returns: { description, actions }',
	);
	expect(problems[1]).toStartWith(
		'apps.counter.odd has an input schema that does not compile: Invalid regular expression',
	);
	expect(problems[2]).toBe('apps.counter.plain must be made with defineAction');
});

test('serve refuses a ui that is not an absolute path, or that is the home or holds or sits in its records', () => {
	// Never created, and under the temp folder rather than /home, which macOS
	// automounts and can stall a realpath.
	const root = join(realpathSync(tmpdir()), 'epicenter-program-test');
	const home = join(root, 'owner');
	const withUi = (ui: unknown) =>
		programOf(
			{ apps: { notes: { description: 'Notes', actions: { count }, ui } } },
			home,
		).problem?.split('\n') ?? [];
	expect(withUi(`${home}/apps/notes/ui/dist`)).toEqual([]);
	expect(withUi(undefined)).toEqual([]);
	expect(withUi('ui/dist')).toEqual([
		"apps.notes.ui must be an absolute path, such as join(import.meta.dir, 'ui/dist')",
	]);
	const refused = [
		'apps.notes.ui must be a build folder, not the home or a folder in or around its data/',
	];
	for (const ui of [
		home,
		root,
		`${home}/data`,
		`${home}/data/pages`,
		`${home}/data/../data/x`,
		// A name that starts with two dots is still a folder in data/.
		`${home}/data/..drafts`,
		`${home}/data/..x/dist`,
	])
		expect(withUi(ui)).toEqual(refused);
	// A sibling whose name starts like data/ is not inside it.
	expect(withUi(`${home}/database-ui`)).toEqual([]);
	expect(withUi(`${home}/..dist`)).toEqual([]);
	// A home whose own name starts with two dots is still inside its parent.
	expect(
		programOf(
			{ apps: { a: { description: 'A', actions: { count }, ui: '/srv' } } },
			'/srv/..home',
		).problem,
	).toContain('must be a build folder');
});

test('serve follows links before deciding a ui holds the home or its records', async () => {
	const { mkdtemp, mkdir, symlink, rm } = await import('node:fs/promises');
	const base = await mkdtemp(join(tmpdir(), 'epicenter-ui-'));
	try {
		const home = join(base, 'home');
		await mkdir(join(home, 'data'), { recursive: true });
		await mkdir(join(home, 'apps', 'a', 'ui', 'dist'), { recursive: true });
		await symlink(join(home, 'data'), join(base, 'to-data'));
		await symlink(home, join(base, 'to-home'));
		// A link in data/ that leads out, as to another disk: a ui written under data/ is still in it.
		await mkdir(join(base, 'disk', 'clips'), { recursive: true });
		await symlink(join(base, 'disk', 'clips'), join(home, 'data', 'clips'));
		const problemOf = (ui: string) =>
			programOf(
				{ apps: { a: { description: 'A', actions: { count }, ui } } },
				home,
			).problem;
		expect(problemOf(join(home, 'apps', 'a', 'ui', 'dist'))).toBeUndefined();
		expect(
			problemOf(join(home, 'apps', 'a', 'ui', 'dist') + '/'),
		).toBeUndefined();
		for (const ui of [
			join(base, 'to-data'),
			join(base, 'to-data', 'pages'),
			join(base, 'to-home'),
			join(home, 'data', 'clips'),
		])
			expect(problemOf(ui)).toContain('must be a build folder');
		// A data/ that is itself a link out of the home: the folder around where it leads is refused.
		const linked = join(base, 'linked');
		await mkdir(join(linked, 'home'), { recursive: true });
		await mkdir(join(linked, 'disk', 'records'), { recursive: true });
		await symlink(
			join(linked, 'disk', 'records'),
			join(linked, 'home', 'data'),
		);
		expect(
			programOf(
				{
					apps: {
						a: {
							description: 'A',
							actions: { count },
							ui: join(linked, 'disk'),
						},
					},
				},
				join(linked, 'home'),
			).problem,
		).toContain('must be a build folder');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});
