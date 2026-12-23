import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Type } from 'typebox';
import { Ok } from 'wellcrafted/result';

import { defineAction } from '../action.js';
import { connect } from '../browser.js';
import { defineEpicenter } from '../epicenter.js';
import { field } from '../field.js';
import { programOf } from './program.js';
import { callAction } from './run.js';

const folder = mkdtempSync(join(tmpdir(), 'epicenter-program-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** What serve refuses in `exported`, one sentence each. */
const problemsOf = (exported: unknown) =>
	programOf(exported, folder).problem?.split('\n') ?? [];

const count = defineAction({
	description: 'Count to a number',
	input: { to: field.integer({ minimum: 1 }) },
	run: ({ to }) => Ok(to),
});

test('serve refuses an apps object missing, and names that are not names', () => {
	const app = { description: 'Counts', actions: { count } };
	expect(problemsOf(defineEpicenter({ actions: { counter: app } }))).toEqual(
		[],
	);
	expect(problemsOf({ counter: app })).toEqual([
		'epicenter.ts must default-export defineEpicenter({ actions, apps })',
	]);
	expect(
		problemsOf({
			registrations: {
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
		registrations: {
			// The app function, not what it returns: a common slip.
			flights: () => ({ description: 'Flights', actions: {} }),
			counter: { description: 'Counts', actions: { count, odd, plain: {} } },
		},
	});
	expect(problems).toHaveLength(3);
	expect(problems[0]).toBe('apps.flights must be a registered action group');
	expect(problems[1]).toStartWith(
		'apps.counter.odd has an input schema that does not compile: Invalid regular expression',
	);
	expect(problems[2]).toBe('apps.counter.plain must be made with defineAction');
});

test('serve refuses a ui that is not an imported index.html, or whose folder is the home or holds or sits in its records', () => {
	// Never created, and under the temp folder rather than /home, which macOS
	// automounts and can stall a realpath.
	const root = join(realpathSync(tmpdir()), 'epicenter-program-test');
	const home = join(root, 'owner');
	const withUi = (ui: unknown) =>
		programOf(
			{
				registrations: {
					notes: { description: 'Notes', actions: { count }, ui },
				},
			},
			home,
		).problem?.split('\n') ?? [];
	/** What `import page from` gives for the page in `folder`. */
	const pageIn = (folder: string) => ({ index: join(folder, 'index.html') });
	expect(withUi(pageIn(`${home}/apps/notes/ui`))).toEqual([]);
	expect(withUi(undefined)).toEqual([]);
	const notPage = [
		"apps.notes.ui must be a page: import page from './ui/index.html', then apps: { notes: page }",
	];
	// The built-folder path an app used to name, and a page path not made absolute by Bun.
	expect(withUi(`${home}/apps/notes/ui/dist`)).toEqual(notPage);
	expect(withUi({ index: 'ui/index.html' })).toEqual(notPage);
	expect(withUi({ index: `${home}/apps/notes/ui/app.html` })).toEqual([
		"apps.notes.ui must be a page named index.html, such as import page from './ui/index.html'",
	]);
	const refused = [
		'apps.notes.ui must be a page outside data/: its folder may not be the home or a folder in or around its data/',
	];
	for (const folder of [
		home,
		root,
		`${home}/data`,
		`${home}/data/pages`,
		`${home}/data/../data/x`,
		// A name that starts with two dots is still a folder in data/.
		`${home}/data/..drafts`,
		`${home}/data/..x/ui`,
	])
		expect(withUi(pageIn(folder))).toEqual(refused);
	// A sibling whose name starts like data/ is not inside it.
	expect(withUi(pageIn(`${home}/database-ui`))).toEqual([]);
	expect(withUi(pageIn(`${home}/..ui`))).toEqual([]);
	// A home whose own name starts with two dots is still inside its parent.
	expect(
		programOf(
			{
				registrations: {
					a: { description: 'A', actions: { count }, ui: pageIn('/srv') },
				},
			},
			'/srv/..home',
		).problem,
	).toContain('must be a page outside data/');
});

test("serve follows links before deciding a page's folder holds the home or its records", async () => {
	const { mkdtemp, mkdir, symlink, rm } = await import('node:fs/promises');
	const base = await mkdtemp(join(tmpdir(), 'epicenter-ui-'));
	try {
		const home = join(base, 'home');
		await mkdir(join(home, 'data'), { recursive: true });
		await mkdir(join(home, 'apps', 'a', 'ui'), { recursive: true });
		await symlink(join(home, 'data'), join(base, 'to-data'));
		await symlink(home, join(base, 'to-home'));
		// A link in data/ that leads out, as to another disk: a page written under data/ is still in it.
		await mkdir(join(base, 'disk', 'clips'), { recursive: true });
		await symlink(join(base, 'disk', 'clips'), join(home, 'data', 'clips'));
		const problemOf = (folder: string, at = home) =>
			programOf(
				{
					registrations: {
						a: {
							description: 'A',
							actions: { count },
							ui: { index: join(folder, 'index.html') },
						},
					},
				},
				at,
			).problem;
		expect(problemOf(join(home, 'apps', 'a', 'ui'))).toBeUndefined();
		for (const folder of [
			join(base, 'to-data'),
			join(base, 'to-data', 'pages'),
			join(base, 'to-home'),
			join(home, 'data', 'clips'),
		])
			expect(problemOf(folder)).toContain('must be a page outside data/');
		// A data/ that is itself a link out of the home: the folder around where it leads is refused.
		const linked = join(base, 'linked');
		await mkdir(join(linked, 'home'), { recursive: true });
		await mkdir(join(linked, 'disk', 'records'), { recursive: true });
		await symlink(
			join(linked, 'disk', 'records'),
			join(linked, 'home', 'data'),
		);
		expect(problemOf(join(linked, 'disk'), join(linked, 'home'))).toContain(
			'must be a page outside data/',
		);
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('every declared schedule is registered and its input checked', () => {
	const load = (to: number) =>
		defineEpicenter({
			actions: { counter: { description: 'Counter', actions: { count } } },
			schedules: {
				tick: {
					cron: '* * * * *',
					action: 'counter.count',
					input: { to },
				},
			},
		});
	expect(programOf(load(1), folder).schedules?.map((job) => job.name)).toEqual([
		'tick',
	]);
	expect(programOf(load(0), folder).problem).toContain('schedules.tick');
});

test('redirects only accept local paths and refuse loops or reserved endpoints', () => {
	const load = (redirects: Record<string, string>) =>
		programOf(defineEpicenter({ actions: {}, redirects }), folder);
	expect(
		load({ '/': '/apps/launcher/', '/today': '/apps/tasks/' }).problem,
	).toBeUndefined();
	expect(load({ '/': 'https://example.com' }).problem).toContain('local path');
	expect(load({ '/': '//example.com' }).problem).toContain('local path');
	expect(load({ today: '/apps/tasks/' }).problem).toContain('local path');
	expect(load({ '/': '/' }).problem).toContain('itself');
	expect(load({ '/mcp': '/apps/tasks/' }).problem).toContain('reserved');
	expect(load({ '/actions/a/b': '/apps/tasks/' }).problem).toContain(
		'reserved',
	);
});

test('HTTP and schedules keep their registration when the author changes the original table or schema', async () => {
	const make = (value: string) =>
		defineAction({
			description: value,
			input: { word: field.text() },
			run: () => Ok(value),
		});
	const apps = {
		demo: {
			description: 'Demo',
			actions: { first: make('first'), other: make('other') },
		},
	};
	const program = programOf(
		defineEpicenter({
			actions: apps,
			schedules: {
				tick: {
					cron: '* * * * *',
					action: 'demo.first',
					input: { word: 'hi' },
				},
			},
		}),
		folder,
	);
	const first = apps.demo.actions.first;
	const job = program.schedules?.[0];
	if (!job) throw Error(program.problem);
	expect(job.target.run).toBe(first);
	Object.assign(apps.demo.actions, { first: apps.demo.actions.other });
	Object.assign(first.input.properties, { word: field.integer() });
	expect(job.target.input.properties.word).toMatchObject({ type: 'string' });
	for (const call of [{ app: 'demo', action: 'first' }, { target: job.target }])
		expect(
			await callAction(program, { ...call, input: JSON.parse(job.inputJson) }),
		).toEqual(Ok('first'));
});

test('scheduled JSON cannot supply uploads, but may omit optional files', () => {
	const upload = defineAction({
		description: 'Upload',
		input: { files: Type.Optional(field.files({ maxItems: 2, maxBytes: 1 })) },
		run: () => Ok(null),
	});
	const apps = { demo: { description: 'Demo', actions: { upload } } };
	const load = (input: object) =>
		programOf(
			{
				registrations: apps,
				schedules: {
					tick: { cron: '* * * * *', action: 'demo.upload', input },
				},
			},
			folder,
		);
	expect(load({}).problem).toBeUndefined();
	expect(load({ files: [{ name: 'x', bytes: 'AA==' }] }).problem).toContain(
		'multipart',
	);
	expect(load({ files: [new File(['a'], 'x')] }).problem).toContain(
		'multipart',
	);
});

test('serve reserves then at both levels, and the browser freezes action keys', () => {
	const app = { description: 'Demo', actions: { count } };
	const reserved: string = 'then';
	const badApp = { [reserved]: app };
	const badAction = {
		demo: { description: 'Demo', actions: { [reserved]: count } },
	};
	for (const apps of [badApp, badAction])
		expect(programOf({ registrations: apps }, folder).problem).toContain(
			reserved,
		);
	const home = defineEpicenter({ actions: { demo: app } });
	const browser = connect<typeof home>();
	expect(Object.isFrozen(browser.demo.count.key)).toBe(true);
	expect(Reflect.set(browser.demo.count, 'key', ['demo', 'other'])).toBe(false);
});

test('registration reads metadata once and refuses broken declarations before serving them', async () => {
	const run = defineAction({ description: 'Run', input: {}, run: () => Ok(1) });
	const schema = run.input;
	let reads = 0;
	Object.defineProperty(run, 'input', {
		get() {
			if (++reads > 1) throw Error('read again');
			return schema;
		},
	});
	const app = { description: 'Demo', actions: { run } };
	const program = programOf({ registrations: { demo: app } }, folder);
	expect(
		await callAction(program, { app: 'demo', action: 'run', input: {} }),
	).toEqual(Ok(1));
	expect(reads).toBe(1);
	expect(programOf({ registrations: { demo: app } }, folder).problem).toContain(
		'read again',
	);
	const broken = Object.assign(() => {}, { input: { type: 'string' } });
	expect(
		problemsOf({
			registrations: { demo: { description: 'Demo', actions: { broken } } },
		})[0],
	).toContain('properties');
});

test('the schema snapshot retains TypeBox refinements and fields named constructor', async () => {
	const check = defineAction({
		description: 'Only yes',
		input: {
			constructor: Type.Refine(Type.String(), (word) => word === 'yes'),
		},
		run: () => Ok(true),
	});
	const program = programOf(
		{ registrations: { demo: { description: 'Demo', actions: { check } } } },
		folder,
	);
	const call = (word: string) =>
		callAction(program, {
			app: 'demo',
			action: 'check',
			input: { constructor: word },
		});
	expect((await call('no')).error?.name).toBe('NotStarted');
	expect(await call('yes')).toEqual(Ok(true));
});

test('MCP selection belongs to the home and distinguishes aliases', () => {
	const app = { description: 'Shared', actions: { count } };
	const apps = { personal: app, work: app, private: app };
	const home = defineEpicenter({
		actions: apps,
		mcp: ['personal.count'],
	});
	const p = programOf(home, folder);
	expect(p.problem).toBeUndefined();
	expect(p.apps.personal?.actions.count?.run).toBe(count);
	expect(p.apps.work?.actions.count?.run).toBe(count);
	expect([...p.mcp.keys()]).toEqual(['personal_count']);
	expect(p.mcp.get('personal_count')?.target).toBe(
		p.apps.personal?.actions.count,
	);
	const other = programOf({ registrations: apps, mcp: ['work.count'] }, folder);
	expect([...other.mcp.keys()]).toEqual(['work_count']);
	expect([...p.mcp.keys()]).toEqual(['personal_count']);
	// @ts-expect-error Names come from this app.
	defineEpicenter({ actions: apps, mcp: ['personal.misspelled'] });
	// @ts-expect-error Unknown apps cannot select tools.
	defineEpicenter({ actions: apps, mcp: ['wrong.count'] });
	for (const mcp of [undefined, []]) {
		const unlisted = programOf({ registrations: apps, mcp }, folder);
		expect(unlisted.problem).toBeUndefined();
		expect(unlisted.mcp.size).toBe(0);
	}
	for (const mcp of [
		['work.missing'],
		['unknown.count'],
		['work.count.extra'],
		['work.count', 'work.count'],
		{ work: ['count'] },
		'work.count',
		[null],
		null,
	]) {
		expect(programOf({ registrations: apps, mcp }, folder).problem).toMatch(
			/mcp/i,
		);
	}
});

test('MCP refuses a grant that cannot supply a required upload', () => {
	for (const file of [
		field.blob(),
		field.files({ maxItems: 2, maxBytes: 4 }),
	]) {
		const read = defineAction({
			description: 'Read',
			input: { file },
			run: () => Ok(null),
		});
		const apps = { demo: { description: 'Demo', actions: { read, count } } };
		expect(programOf({ registrations: apps }, folder).problem).toBeUndefined();
		const program = programOf(
			{ registrations: apps, mcp: ['demo.count', 'demo.read'] },
			folder,
		);
		expect(program.problem).toMatch(/demo.read.*required.*file/i);
		expect(program.mcp.size).toBe(0);
	}
});

test('obsolete field exclusions cannot silently become visible inputs', () => {
	expect(() => {
		// @ts-expect-error Old JavaScript callers must fail too, even with other valid options.
		field.text({ description: 'Text', mcp: false });
	}).toThrow(/unsupported field option "mcp"/i);
	const read = defineAction({
		description: 'Old app',
		input: {
			privateHint: Type.Optional(Type.String({ 'x-epicenter-mcp': false })),
		},
		run: () => Ok(null),
	});
	const p = programOf(
		{
			registrations: { demo: { description: 'Demo', actions: { read } } },
			mcp: ['demo.read'],
		},
		folder,
	);
	expect(p.problem).toMatch(/demo.read.*privateHint.*x-epicenter-mcp/);
	expect(p.mcp.size).toBe(0);
});
