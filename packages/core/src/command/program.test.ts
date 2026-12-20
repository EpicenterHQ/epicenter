import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TSchema, Type } from 'typebox';
import { Ok } from 'wellcrafted/result';
import { defineAction } from '../action.js';
import { connect } from '../browser.js';
import { defineData } from '../data.js';
import { defineEpicenter, mount, schedule } from '../epicenter.js';
import { field } from '../field.js';
import { readInstallation } from '../installation.js';
import { loadProgram, programOf } from './program.js';
import { callAction } from './run.js';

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

test('serve refuses a ui that is not an imported index.html, or whose folder is the home or holds or sits in its records', () => {
	// Never created, and under the temp folder rather than /home, which macOS
	// automounts and can stall a realpath.
	const root = join(realpathSync(tmpdir()), 'epicenter-program-test');
	const home = join(root, 'owner');
	const withUi = (ui: unknown) =>
		programOf(
			{ apps: { notes: { description: 'Notes', actions: { count }, ui } } },
			home,
		).problem?.split('\n') ?? [];
	/** What `import page from` gives for the page in `folder`. */
	const pageIn = (folder: string) => ({ index: join(folder, 'index.html') });
	expect(withUi(pageIn(`${home}/apps/notes/ui`))).toEqual([]);
	expect(withUi(undefined)).toEqual([]);
	const notPage = [
		"apps.notes.ui must be a page: import page from './ui/index.html', then ui: page",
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
				apps: {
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
					apps: {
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

test('a clone validates the same scheduled calls as the publisher but runs none', async () => {
	const home = mkdtempSync(join(folder, 'installation-'));
	const file = join(home, '.epicenter/installation.json');
	const apps = { counter: { description: 'Counter', actions: { count } } };
	const load = (to = 1) =>
		defineEpicenter({
			installation: readInstallation(home),
			apps,
			schedules: {
				tick: {
					cron: '* * * * *',
					action: ['counter', 'count'],
					input: { to },
				},
			},
		});
	for (const config of [undefined, {}, { runSharedJobs: false }]) {
		if (config) await Bun.write(file, JSON.stringify(config));
		expect(load().schedules).toBeUndefined();
		expect(programOf(load(), home).apps.counter?.actions.count?.run).toBe(
			count,
		);
		expect(programOf(load(), home).schedules).toBeUndefined();
		expect(programOf(load(0), home).problem).toContain('schedules.tick');
	}
	await Bun.write(file, '{"runSharedJobs":true}');
	expect(programOf(load(), home).schedules?.map(({ name }) => name)).toEqual([
		'tick',
	]);
	expect(programOf(load(0), home).problem).toContain('schedules.tick');
});

test('serve --host runs schedules even when installation.json has not opted in', async () => {
	const core = import.meta.resolve('../index.js');
	for (const config of [undefined, { runSharedJobs: false }]) {
		const home = mkdtempSync(join(folder, 'host-override-'));
		if (config)
			await Bun.write(
				join(home, '.epicenter/installation.json'),
				JSON.stringify(config),
			);
		await Bun.write(
			join(home, 'epicenter.ts'),
			`
			import { defineAction, defineEpicenter, Ok, readInstallation } from ${JSON.stringify(core)};
			const tick = defineAction({ description: 'Tick', input: {}, run: () => Ok(1) });
			export default defineEpicenter({
				installation: readInstallation(import.meta.dir),
				apps: { counter: { description: 'Counter', actions: { tick } } },
				schedules: {
					tick: { cron: '* * * * *', action: ['counter', 'tick'], input: {} },
				},
			});
			`,
		);
		const local = await loadProgram({ folder: home, port: 0 }, false);
		expect(local.problem).toBeUndefined();
		expect(local.schedules).toBeUndefined();
		const hosted = await loadProgram({ folder: home, port: 0 }, true);
		expect(hosted.problem).toBeUndefined();
		expect(hosted.schedules?.map(({ name }) => name)).toEqual(['tick']);
	}
});

test('bad local settings cannot silently turn schedules on or off', async () => {
	const home = mkdtempSync(join(folder, 'invalid-'));
	for (const value of [
		'{',
		'null',
		'[]',
		'{"runSharedJobs":"false"}',
		'{"runSharedJobs":true,"typo":true}',
	]) {
		await Bun.write(join(home, '.epicenter/installation.json'), value);
		expect(() => readInstallation(home)).toThrow('installation.json');
	}
});

test('HTTP and schedules keep their registration when the author changes the original table or schema', async () => {
	const make = (value: string) =>
		defineAction({
			description: value,
			input: { word: field.text() },
			run: () => Ok(value),
		});
	const apps = mount({
		demo: {
			description: 'Demo',
			actions: { first: make('first'), other: make('other') },
		},
	});
	const program = programOf(
		defineEpicenter({
			apps,
			schedules: {
				tick: schedule('* * * * *', apps.demo.actions.first, { word: 'hi' }),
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

test('schedule validation decodes files and checks aggregate bytes even on an idle host', () => {
	const upload = defineAction({
		description: 'Upload',
		input: { files: field.files({ maxItems: 2, maxBytes: 1 }) },
		run: () => Ok(null),
	});
	const apps = { demo: { description: 'Demo', actions: { upload } } };
	const load = (...bytes: string[]) =>
		programOf(
			{
				apps,
				inactiveSchedules: {
					tick: {
						cron: '* * * * *',
						action: ['demo', 'upload'],
						input: {
							files: bytes.map((bytes, i) => ({ name: String(i), bytes })),
						},
					},
				},
			},
			folder,
			false,
		);
	expect(load('AA==').problem).toBeUndefined();
	expect(load('!!!!').problem).toContain('valid base64');
	expect(load('AA==', 'AA==').problem).toContain('file size limit');
});

test('mount and serve reserve then at both levels, and the browser freezes action keys', () => {
	const app = { description: 'Demo', actions: { count } };
	const reserved: string = 'then';
	const badApp = { [reserved]: app };
	const badAction = {
		demo: { description: 'Demo', actions: { [reserved]: count } },
	};
	expect(() => mount(badApp)).toThrow(reserved);
	expect(() => mount(badAction)).toThrow(reserved);
	for (const apps of [badApp, badAction])
		expect(programOf({ apps }, folder).problem).toContain(reserved);
	const home = defineEpicenter({ apps: { demo: app } });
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
	const program = programOf({ apps: { demo: app } }, folder);
	expect(
		await callAction(program, { app: 'demo', action: 'run', input: {} }),
	).toEqual(Ok(1));
	expect(reads).toBe(1);
	expect(programOf({ apps: { demo: app } }, folder).problem).toContain(
		'read again',
	);
	const broken = Object.assign(() => {}, { input: { type: 'string' } });
	expect(
		problemsOf({
			apps: { demo: { description: 'Demo', actions: { broken } } },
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
		{ apps: { demo: { description: 'Demo', actions: { check } } } },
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

test('only top-level, well-formed action fields can request upload decoding', () => {
	const load = (value: TSchema) => {
		const send = defineAction({
			description: 'Test',
			input: { value },
			run: () => Ok(null),
		});
		return programOf(
			{ apps: { demo: { description: 'Demo', actions: { send } } } },
			folder,
		);
	};
	const blob = load(field.blob({ optional: true })).apps.demo?.actions.send
		?.input.properties.value;
	// A 0.4 launcher reads the exclusion on the snapshot, never over JSON.
	expect(
		Object.getOwnPropertyDescriptor(blob ?? {}, 'x-epicenter-mcp'),
	).toMatchObject({ value: false, enumerable: false });
	for (const input of [
		field.list(field.blob()),
		Type.Object({ clip: field.blob() }),
		Type.Union([Type.Null(), field.blob()]),
	])
		expect(load(input).problem).toContain('top-level');
	expect(
		load(Type.Object({}, { 'x-epicenter-upload': { maxBytes: 2 } })).problem,
	).toContain('field.blob');
	expect(
		load(Type.String({ 'x-epicenter-upload': { maxBytes: -1 } })).problem,
	).toContain('Invalid upload');
	expect(
		load(Type.Object({ 'x-epicenter-upload': field.text() })).problem,
	).toBeUndefined();
	expect(() =>
		defineData(folder, {
			notes: { description: 'Notes', fields: { clip: field.blob() } },
		}),
	).toThrow('top-level');
	expect(() => field.files({ min: 2, maxItems: 1, maxBytes: 4 })).toThrow(
		'min',
	);
	// @ts-expect-error A removed field option must fail loudly even from JavaScript.
	expect(() => field.text({ optional: true, mcp: false })).toThrow(
		'on the action',
	);
});

test('a schedule validates JSON and restores typed bytes on every run', async () => {
	const send = defineAction({
		description: 'Send',
		input: {
			clip: field.blob({ maxBytes: 1 }),
			parts: field.files({ min: 1, maxBytes: 2, maxItems: 2, optional: true }),
		},
		async run({ clip, parts }) {
			return Ok([
				await clip.text(),
				clip.type,
				parts?.[0]?.name ?? '',
				parts?.[0]?.type ?? '',
			]);
		},
	});
	const apps = mount({ demo: { description: 'Demo', actions: { send } } });
	const tick = schedule('* * * * *', apps.demo.actions.send, {
		clip: { bytes: 'YQ==', type: 'audio/wav' },
		parts: [{ name: 'a', bytes: 'YQ==', type: 'audio/mp4' }],
	});
	const program = programOf(
		defineEpicenter({ apps, schedules: { tick } }),
		folder,
	);
	const job = program.schedules?.[0];
	if (!job) throw Error(program.problem);
	for (let i = 0; i < 2; i++)
		expect(
			await callAction(program, {
				target: job.target,
				input: JSON.parse(job.inputJson),
			}),
		).toEqual(Ok(['a', 'audio/wav', 'a', 'audio/mp4']));
	// @ts-expect-error A Blob would stringify to an empty object.
	schedule('* * * * *', apps.demo.actions.send, { clip: new Blob() });
	const empty = schedule('* * * * *', apps.demo.actions.send, {
		clip: 'YQ==',
		parts: [],
	});
	expect(
		programOf(defineEpicenter({ apps, schedules: { empty } }), folder).problem,
	).toContain('parts');
});

test('older upload declarations with explicit MCP exclusions still load and decode', async () => {
	const markers = {
		'x-epicenter-blob': true,
		'x-maxBytes': 2,
		'x-epicenter-mcp': false,
	};
	const bytes = Type.String({ contentEncoding: 'base64', maxLength: 4 });
	const send = defineAction({
		description: 'Send',
		input: {
			clip: Type.Unsafe<Blob>({ ...bytes, ...markers }),
			parts: Type.Unsafe<File[]>(
				Type.Array(
					Type.Object(
						{ name: Type.String(), bytes },
						{ additionalProperties: false },
					),
					{ maxItems: 2, ...markers },
				),
			),
		},
		async run({ clip, parts }) {
			return Ok([await clip.text(), parts[0]?.name ?? '']);
		},
	});
	const program = programOf(
		{ apps: { demo: { description: 'Demo', actions: { send } } } },
		folder,
	);
	expect(
		await callAction(program, {
			app: 'demo',
			action: 'send',
			input: { clip: 'YQ==', parts: [{ name: 'a', bytes: 'YQ==' }] },
		}),
	).toEqual(Ok(['a', 'a']));
});
