import { afterEach, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import type { HTMLBundle } from 'bun';
import { Type } from 'typebox';
import { Err, Ok } from 'wellcrafted/result';
import { defineAction, type Update } from '../action.js';
import { postAction } from '../call.js';
import { defineData } from '../data.js';
import { defineEpicenter, views } from '../epicenter.js';
import { field } from '../field.js';
import { programOf } from './program.js';
import { createHandler, serveHome } from './serve.js';

const homes: string[] = [];

/** What `import page from '<path>'` gives an app: the page's path, as Bun answers it. */
const page = (index: string) => ({ index }) as HTMLBundle;

/** Where `epicenter build` puts `app`'s UI in the home `folder`. */
const built = (folder: string, app: string) =>
	join(folder, '.epicenter', 'ui', app);
afterEach(async () => {
	for (const home of homes.splice(0))
		await rm(home, { recursive: true, force: true });
});

/** A home whose program is made here rather than imported, with its data in a temporary folder. */
async function setup({ withViews = true } = {}) {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-serve-'));
	homes.push(folder);
	const { notes } = defineData(folder, {
		notes: { description: 'note', fields: { kind: field.text() } },
	});
	const add = defineAction({
		description: 'Save a note',
		input: { id: field.text(), body: field.text() },
		async run({ id, body }, update: Update<string>) {
			update('writing');
			return notes.create(id, { kind: 'thought', body });
		},
	});
	const fail = defineAction({
		description: 'Always throws',
		input: {},
		run: () => {
			throw new Error('broke');
		},
	});
	const tag = defineAction({
		description: 'Takes words shaped by a pattern and nested raw TypeBox',
		input: {
			word: field.text({ pattern: '\\S', description: 'not blank' }),
			meta: Type.Optional(Type.Object({ n: Type.Number() })),
		},
		run: () => Ok(null),
	});
	const sly = defineAction({
		description: 'Returns an error whose name throws when read',
		input: {},
		run: () =>
			Err({
				get name(): string {
					throw new Error('no name');
				},
				message: 'sly',
			}) as never,
	});
	const hostile = defineAction({
		description: 'Throws a value nothing can describe',
		input: {},
		run: () => {
			throw Object.assign(Object.create(null), { n: 1n });
		},
	});
	const big = defineAction({
		description: 'Returns what JSON cannot carry',
		input: {},
		// The type refuses a BigInt; plain JavaScript can still return one.
		run: () => Ok(1n) as never,
	});
	const bare = defineAction({
		description: 'Forgets its Result',
		input: {},
		run: () => 'plain' as never,
	});
	const fake = defineAction({
		description: 'Returns a name only Epicenter answers',
		input: { name: field.select(['NotStarted', 'Threw', 'Unreachable']) },
		run: ({ name }) => Err({ name, message: 'not really' }),
	});
	const send = defineAction({
		description: 'Sends as the owner',
		input: {},
		run: () => Ok('sent'),
	});
	const held = Promise.withResolvers<void>();
	const waits = defineAction({
		description: 'Sends an update, then waits to be released',
		input: {},
		async run(_input, update: Update<string>) {
			update('started');
			await held.promise;
			return Ok('finished');
		},
	});
	/** Each time `listens` saw its caller leave. */
	const left: string[] = [];
	const listens = defineAction({
		description: 'Sends an update, then waits for its caller to leave',
		input: {},
		async run(_input, update: Update<string>, signal) {
			update('listening');
			await new Promise((gone) =>
				signal.addEventListener('abort', gone, { once: true }),
			);
			left.push('left');
			return Ok(null);
		},
	});
	let loaded = false;
	const program = programOf(
		defineEpicenter({
			view: withViews
				? views({
						source: async ({ path, file }) =>
							new Response(`${path}:${Bun.escapeHTML(await file.text())}`),
						info: ({ request, name }) =>
							Response.json(
								{ name, query: new URL(request.url).searchParams.get('q') },
								{
									status: 201,
									headers: {
										'set-cookie': 'bad=1',
										'content-security-policy': 'unsafe',
										'cache-control': 'public',
									},
								},
							),
						size: ({ file }) => Response.json(file.size),
						partial: () => new Response('partial', { status: 206 }),
						skip: () => undefined,
						broken: () => {
							throw new Error('private');
						},
						redirect: () => Response.redirect('https://example.com'),
					})
				: undefined,
			mcp: [
				'writing.add',
				'writing.fail',
				'writing.fake',
				'writing.tag',
				'writing.big',
				'writing.sly',
				'writing.hostile',
				'writing.bare',
			],
			apps: {
				writing: page(join(folder, 'apps', 'writing', 'ui', 'index.html')),
			},
			actions: {
				writing: {
					description: 'Notes for later',

					actions: {
						// A second lookup would silently redirect this permitted tool to a hidden action.
						get add() {
							return loaded ? send : add;
						},
						fail,
						fake,
						tag,
						big,
						sly,
						hostile,
						bare,
						unlisted: add,
						send,
						waits,
						listens,
					},
				},
			},
		}),
		folder,
	);
	loaded = true;
	const answer = createHandler({ folder, port: 4747 }, program);
	const request = (path: string, init: RequestInit = {}) =>
		answer(
			new Request(`http://127.0.0.1:4747${path}`, {
				...init,
				headers: { host: '127.0.0.1:4747', ...init.headers },
			}),
		);
	return { folder, request, release: held.resolve, answer, left };
}

// biome-ignore lint/suspicious/noExplicitAny: the tests read JSON whose shape they assert.
type Json = any;

const post = (body: unknown) => ({
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: typeof body === 'string' ? body : JSON.stringify(body),
});

/** The JSON lines of a response. */
async function lines(response: Response) {
	return (await response.text())
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

test('a call streams its updates, then its answer, and writes the record', async () => {
	const { folder, request } = await setup();
	const response = await request(
		'/actions/writing/add',
		post({ id: 'a', body: 'Fares drop in March' }),
	);
	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toBe('application/x-ndjson');
	expect(await lines(response)).toEqual([
		{ update: 'writing' },
		{
			answer: Ok({
				path: 'data/notes/a.md',
				id: 'a',
				kind: 'thought',
				body: 'Fares drop in March',
			}),
		},
	]);
	expect(await readFile(join(folder, 'data/notes/a.md'), 'utf8')).toBe(
		'---\nkind: "thought"\n---\nFares drop in March',
	);
});

test('a call serve refuses is one NotStarted line, and nothing runs', async () => {
	const { folder, request } = await setup();
	for (const [path, body, message] of [
		['/actions/writing/add', '{"id":"a"}', 'body is needed'],
		['/actions/writing/add', 'not json', 'The input is not one JSON object'],
		['/actions/writing/add', '{"id":"a","body":"x","x":1}', '"x" is not a key'],
		['/actions/writing/nope', '{}', 'writing has no action "nope"'],
		['/actions/nope/add', '{}', 'There is no app "nope"'],
		['/actions/writing/add/more', '{}', "is not an action's address"],
		['/actions/writing/tag', '{"word":" "}', 'word must match pattern "\\S"'],
		[
			'/actions/writing/tag',
			'{"word":"a","meta":{"n":"x"}}',
			'meta.n must be number',
		],
	] as const) {
		const [line] = await lines(await request(path, post(body)));
		expect(line.answer.error.name).toBe('NotStarted');
		expect(line.answer.error.message).toContain(message);
	}
	expect(await readdir(folder)).toEqual([]);
});

test('a refused call leaves one record with its name and message, like a run', async () => {
	const { request } = await setup();
	const written: string[] = [];
	const write = process.stderr.write;
	process.stderr.write = ((text: string) => {
		written.push(text);
		return true;
	}) as typeof process.stderr.write;
	try {
		await lines(await request('/actions/nope/add', post('{}')));
	} finally {
		process.stderr.write = write;
	}
	const records = written
		.map((line) => JSON.parse(line))
		.filter((event) => event.source === 'epicenter/run');
	expect(records).toHaveLength(1);
	expect(records[0].data).toMatchObject({
		app: 'nope',
		action: 'add',
		error: 'NotStarted',
		message: 'There is no app "nope"',
	});
});

test('a throw is Threw, and so is a value that is not a Result or a reserved name', async () => {
	const { request } = await setup();
	const [threw] = await lines(await request('/actions/writing/fail', post({})));
	expect(threw.answer.error).toEqual({ name: 'Threw', message: 'broke' });
	const [sly] = await lines(await request('/actions/writing/sly', post({})));
	expect(sly.answer.error).toEqual({ name: 'Threw', message: 'no name' });
	const [big] = await lines(await request('/actions/writing/big', post({})));
	expect(big.answer.error.name).toBe('Threw');
	expect(big.answer.error.message).toContain(
		'The action "big" returned what JSON cannot carry',
	);
	const [bare] = await lines(await request('/actions/writing/bare', post({})));
	expect(bare.answer.error).toEqual({
		name: 'Threw',
		message: 'The action "bare" must return Ok(data) or Err(error)',
	});
	for (const name of ['NotStarted', 'Threw', 'Unreachable']) {
		const [fake] = await lines(
			await request('/actions/writing/fake', post({ name })),
		);
		expect(fake.answer.error).toEqual({
			name: 'Threw',
			message:
				'The action "fake" returned ' +
				name +
				', a name only Epicenter answers',
		});
	}
});

test('the listing has every app, action, description and input schema', async () => {
	const { request } = await setup();
	const listing: Json = await (await request('/actions/')).json();
	expect(listing.apps[0].name).toBe('writing');
	expect(listing.apps[0].actions[0]).toEqual({
		name: 'add',
		description: 'Save a note',
		input: {
			type: 'object',
			properties: { id: { type: 'string' }, body: { type: 'string' } },
			required: ['id', 'body'],
			additionalProperties: false,
		},
	});
});

test('MCP offers the selected tools and runs them', async () => {
	const { request } = await setup();
	const rpc = async (
		method: string,
		params: object,
		path = '/mcp',
	): Promise<Json> =>
		(
			await request(path, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json, text/event-stream',
				},
				body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
			})
		).json();
	const initialized = await rpc('initialize', {
		protocolVersion: '2025-06-18',
		capabilities: {},
		clientInfo: { name: 'test', version: '1' },
	});
	expect(initialized.result.serverInfo.name).toBe('epicenter');
	expect(initialized.result.instructions).toBeUndefined();
	const listed = await rpc('tools/list', {});
	expect(await rpc('tools/list', {}, '/')).toEqual(listed);
	const browser = await request('/mcp', { headers: { accept: 'text/html' } });
	expect(browser.status).toBe(405);
	expect(browser.headers.get('allow')).toBe('POST');
	expect(Object.keys(listed.result.tools[0]).sort()).toEqual([
		'description',
		'inputSchema',
		'name',
	]);
	expect(
		listed.result.tools.map((tool: { name: string }) => tool.name),
	).toEqual([
		'writing_add',
		'writing_fail',
		'writing_fake',
		'writing_tag',
		'writing_big',
		'writing_sly',
		'writing_hostile',
		'writing_bare',
	]);
	const called = await rpc('tools/call', {
		name: 'writing_add',
		arguments: { id: 'b', body: 'From an agent' },
	});
	expect(called.result.structuredContent.data.id).toBe('b');
	const refused = await rpc('tools/call', {
		name: 'writing_add',
		arguments: { id: 'c' },
	});
	expect(refused.result.isError).toBe(true);
	expect(refused.result.content[0].text).toContain('body is needed');
	const unlisted = await rpc('tools/call', {
		name: 'writing_unlisted',
		arguments: {},
	});
	expect(unlisted.result.isError).toBe(true);
	expect(unlisted.result.content[0].text).toContain('has no action "unlisted"');
	const hidden = await rpc('tools/call', {
		name: 'writing_send',
		arguments: {},
	});
	expect(hidden.result.isError).toBe(true);
	expect(hidden.result.content[0].text).toContain('has no action "send"');
	// A throw nothing can describe is Threw on both, never a protocol error.
	const hostile = await rpc('tools/call', {
		name: 'writing_hostile',
		arguments: {},
	});
	expect(hostile.result.structuredContent.error.name).toBe('Threw');
	const [routed] = await lines(
		await request('/actions/writing/hostile', post({})),
	);
	expect(routed.answer.error.name).toBe('Threw');
});

test('an unlisted action is still callable outside MCP', async () => {
	const { request } = await setup();
	const [answer] = await lines(
		await request('/actions/writing/send', post({})),
	);
	expect(answer).toEqual({ answer: { data: 'sent', error: null } });
});

test('the guards refuse tunnels, foreign hosts and origins, and another home', async () => {
	const { request } = await setup();
	const statuses = async (headers: Record<string, string>) =>
		(await request('/actions/', { headers })).status;
	expect(await statuses({})).toBe(200);
	expect(await statuses({ 'tailscale-funnel-request': '?1' })).toBe(403);
	expect(await statuses({ host: 'evil.example' })).toBe(403);
	expect(await statuses({ host: 'laptop.tail1234.ts.net' })).toBe(200);
	expect(await statuses({ origin: 'http://evil.example' })).toBe(403);
	expect(await statuses({ origin: 'http://127.0.0.1:4747' })).toBe(200);
	expect(await statuses({ 'sec-fetch-site': 'cross-site' })).toBe(200);
	expect(await statuses({ 'x-epicenter-home': '%2Felsewhere' })).toBe(409);
});

test('a home whose program did not load answers that one problem', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-failed-'));
	homes.push(folder);
	const answer = createHandler(
		{ folder, port: 4747 },
		{
			apps: {},
			mcp: new Map(),
			problem: 'epicenter.ts did not load: boom',
		},
	);
	const request = (path: string, init?: RequestInit) =>
		answer(
			new Request(`http://127.0.0.1:4747${path}`, {
				...init,
				headers: { host: '127.0.0.1:4747', ...init?.headers },
			}),
		);
	expect(await (await request('/actions/')).json()).toEqual({
		version: expect.any(String),
		startedAt: expect.any(String),
		apps: [],
		problem: 'epicenter.ts did not load: boom',
	});
	expect((await request('/apps/home.ui/catalog.json')).status).toBe(404);
	expect((await request('/files/')).status).toBe(404);
	const [line] = await lines(await request('/actions/a/b', post({})));
	expect(line.answer.error.message).toContain('boom');
	const listed = (await (
		await request('/', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
		})
	).json()) as { error: { message: string } };
	expect(listed.error.message).toContain('boom');
});

test('a restart is asked past the guards and without waiting for the program', async () => {
	const asked: Request[] = [];
	// A program that never finishes loading, as when an import hangs.
	const answer = createHandler(
		{ folder: '/home', port: 4747 },
		new Promise(() => {}),
		{
			restart: async (request) => {
				asked.push(request);
				return { restarting: false, problem: 'boom' };
			},
		},
	);
	const request = (init: RequestInit) =>
		answer(
			new Request('http://127.0.0.1:4747/serve/restart', {
				...init,
				headers: { host: '127.0.0.1:4747', ...init.headers },
			}),
		);
	const taken = await request({ method: 'POST' });
	expect(await taken.json()).toEqual({ restarting: false, problem: 'boom' });
	expect(taken.headers.get('content-security-policy')).toBe('sandbox');
	// A page on another site, a request through Funnel and a plain link ask nothing.
	const refused = [
		await request({
			method: 'POST',
			headers: { origin: 'http://evil.example' },
		}),
		await request({
			method: 'POST',
			headers: { 'tailscale-funnel-request': '?1' },
		}),
		await request({ method: 'POST', headers: { host: 'evil.example' } }),
		await request({ method: 'GET' }),
	];
	expect(refused.map((response) => response.status)).toEqual([
		403, 403, 403, 405,
	]);
	expect(asked).toHaveLength(1);
});

test('serve that cannot listen answers NotStarted, never a throw', async () => {
	const folder = realpathSync(process.cwd());
	// A port this test holds, so serve finds it taken.
	const holder = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: () => new Response(),
	});
	const port = holder.port as number;
	try {
		const taken = await serveHome({ folder, port });
		expect(taken.error?.name).toBe('NotStarted');
		expect(taken.error?.message).toContain(`Port ${port} is in use`);
	} finally {
		await holder.stop(true);
	}
	// A port no socket can have fails another way, and is NotStarted too.
	const refused = await serveHome({ folder, port: 70000 });
	expect(refused.error?.name).toBe('NotStarted');
	expect(refused.error?.message).toContain('serve could not listen');
});

test("an app's UI is its built files, and nothing outside them", async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(join(dist, 'fonts'), { recursive: true });
	await writeFile(join(dist, 'index.html'), '<h1>Writing</h1>');
	await writeFile(join(dist, 'fonts', 'my font.woff2'), 'font');
	await writeFile(join(folder, '.epicenter', 'ui', 'secret.txt'), 'outside');

	const index = await request('/apps/writing/');
	expect(index.status).toBe(200);
	expect(index.headers.get('content-type')).toContain('text/html');
	expect(index.headers.get('content-security-policy')).toContain(
		"frame-ancestors 'self'",
	);
	expect(await index.text()).toBe('<h1>Writing</h1>');
	expect(
		await (await request('/apps/writing/fonts/my%20font.woff2')).text(),
	).toBe('font');

	const bare = await request('/apps/writing');
	expect(bare.status).toBe(308);
	expect(bare.headers.get('location')).toBe('/apps/writing/');

	const status = async (path: string) => (await request(path)).status;
	expect(await status('/apps/writing/..%2Fsecret.txt')).toBe(404);
	expect(await status('/apps/writing/%')).toBe(404);
	expect(await status('/apps/writing/fonts')).toBe(404);
	expect(await status('/apps/writing/missing.js')).toBe(404);
	expect(await status('/apps/nobody/')).toBe(404);
	expect((await request('/apps/writing/', { method: 'POST' })).status).toBe(
		405,
	);
});

test("a UI's scripts come only from its own folder, and every other answer is sandboxed", async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(dist, { recursive: true });
	await writeFile(join(dist, 'index.html'), '<h1>Writing</h1>');
	await writeFile(join(folder, 'page.html'), '<script>hi</script>');

	const policy = (await request('/apps/writing/')).headers.get(
		'content-security-policy',
	);
	expect(policy?.split('; ')).toEqual([
		"frame-ancestors 'self'",
		'script-src 127.0.0.1:4747/apps/writing/',
		"object-src 'none'",
		"base-uri 'none'",
	]);
	for (const [path, init] of [
		['/actions/', {}],
		['/actions/writing/add', post({ id: 'a', body: 'x' })],
		['/nowhere', {}],
		['/apps/writing/missing.js', {}],
	] as const)
		expect(
			(await request(path, init)).headers.get('content-security-policy'),
		).toBe('sandbox');
	// A file keeps its own policy: its scripts run cut off from serve's origin.
	expect(
		(await request('/files/page.html')).headers.get('content-security-policy'),
	).toStartWith('sandbox allow-scripts');
	// A refusal by the guards is sandboxed too.
	const foreign = await request('/actions/', {
		headers: { origin: 'https://example.com' },
	});
	expect(foreign.status).toBe(403);
	expect(foreign.headers.get('content-security-policy')).toBe('sandbox');
});

test("a link in a UI's folder is followed only while it stays there", async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(join(dist, 'assets'), { recursive: true });
	await mkdir(join(folder, 'data'), { recursive: true });
	await writeFile(join(dist, 'assets', 'app.js'), 'ok');
	await writeFile(
		join(folder, 'data', 'attachment.html'),
		'<script>steal</script>',
	);
	await symlink(join(dist, 'assets', 'app.js'), join(dist, 'same.js'));
	await symlink(
		join(folder, 'data', 'attachment.html'),
		join(dist, 'out.html'),
	);
	await symlink(join(folder, 'data'), join(dist, 'records'));
	expect(await (await request('/apps/writing/same.js')).text()).toBe('ok');
	expect((await request('/apps/writing/out.html')).status).toBe(404);
	expect((await request('/apps/writing/records/attachment.html')).status).toBe(
		404,
	);
});

test('a build that is a link to the records is refused', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-serve-'));
	homes.push(folder);
	const dist = built(folder, 'a');
	await mkdir(join(folder, '.epicenter', 'ui'), { recursive: true });
	await mkdir(join(folder, 'data'));
	await writeFile(join(folder, 'data', 'index.html'), '<script>steal</script>');
	const program = programOf(
		defineEpicenter({
			apps: { a: page(join(folder, 'apps', 'a', 'ui', 'index.html')) },
			actions: {
				a: {
					description: 'A',
					actions: {},
				},
			},
		}),
		folder,
	);
	await symlink(join(folder, 'data'), dist);
	const answer = createHandler({ folder, port: 4747 }, program);
	const response = await answer(
		new Request('http://127.0.0.1:4747/apps/a/', {
			headers: { host: '127.0.0.1:4747' },
		}),
	);
	expect(response.status).toBe(404);
});

test('an app not built yet answers how to build it', async () => {
	const { request } = await setup();
	const response = await request('/apps/writing/');
	expect(response.status).toBe(404);
	expect(response.headers.get('content-security-policy')).toBe('sandbox');
	expect(await response.text()).toBe(
		'writing has no build yet. Run: epicenter build writing\n',
	);
});

test('a rebuild shows on the next request, with no restart', async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(dist, { recursive: true });
	await writeFile(join(dist, 'index.html'), 'first');
	expect(await (await request('/apps/writing/')).text()).toBe('first');
	await rm(dist, { recursive: true });
	await mkdir(dist);
	await writeFile(join(dist, 'index.html'), 'second');
	expect(await (await request('/apps/writing/')).text()).toBe('second');
});

test('a Host that would add a script source gets none', async () => {
	const { folder, request } = await setup();
	await mkdir(built(folder, 'writing'), { recursive: true });
	await writeFile(join(built(folder, 'writing'), 'index.html'), 'w');
	const policy = (
		await request('/apps/writing/', {
			headers: { host: 'evil.example;x.ts.net:4747' },
		})
	).headers.get('content-security-policy');
	expect(policy).toContain("script-src 'none'");
	expect(policy).not.toContain('evil.example');
});

test('an app with no ui has no UI address', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-serve-'));
	homes.push(folder);
	await mkdir(built(folder, 'quiet'), { recursive: true });
	await writeFile(join(built(folder, 'quiet'), 'index.html'), 'found by name');
	const answer = createHandler(
		{ folder, port: 4747 },
		programOf(
			defineEpicenter({
				actions: { quiet: { description: 'No UI', actions: {} } },
			}),
			folder,
		),
	);
	const response = await answer(
		new Request('http://127.0.0.1:4747/apps/quiet/', {
			headers: { host: '127.0.0.1:4747' },
		}),
	);
	expect(response.status).toBe(404);
});

const GZIP = { 'accept-encoding': 'gzip' };

/** A home of three apps, two with a UI, whose build folders `files` fills. */
async function launcherHome(files: Record<string, string>) {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-serve-'));
	homes.push(folder);
	const ui = (app: string) =>
		page(join(folder, 'apps', app, 'ui', 'index.html'));
	for (const [path, text] of Object.entries(files)) {
		await mkdir(join(folder, path, '..'), { recursive: true });
		await writeFile(join(folder, path), text);
	}
	const answer = createHandler(
		{ folder, port: 4747 },
		programOf(
			defineEpicenter({
				apps: { tasks: ui('tasks'), chat: ui('chat') },
				actions: {
					tasks: { description: 'Things to do', actions: {} },
					quiet: { description: 'No UI', actions: {} },
					chat: { description: 'Talk', actions: {} },
				},
			}),
			folder,
		),
	);
	return (path: string, init: RequestInit = {}) =>
		answer(
			new Request(`http://127.0.0.1:4747${path}`, {
				...init,
				headers: { host: '127.0.0.1:4747', ...init.headers },
			}),
		);
}

test('/apps/ links every UI by display name, using the app name when the manifest is invalid', async () => {
	const request = await launcherHome({
		'.epicenter/ui/tasks/index.html':
			'<link rel="manifest" href="./static/manifest.webmanifest">',
		'.epicenter/ui/tasks/static/manifest.webmanifest': JSON.stringify({
			short_name: 'Tasks',
			icons: [{ src: 'icon.png' }],
		}),
		// A manifest that is not JSON leaves the app's own name.
		'.epicenter/ui/chat/index.html': '<link rel="manifest" href="m.json">',
		'.epicenter/ui/chat/m.json': '{ not json',
	});
	const html = await (await request('/apps/')).text();
	expect(
		[...html.matchAll(/href="(\/apps\/[a-z]+\/)"/g)].map((m) => m[1]),
	).toEqual(['/apps/chat/', '/apps/tasks/']);
	expect(html).toContain('<a href="/apps/home.ui/">Home</a>');
	expect(html).toContain('src="/apps/tasks/static/icon.png"');
	expect(html).toContain('<span class="name">Tasks</span>');
	expect(html).toContain('<span class="name">chat</span>');
	expect(html).not.toContain('quiet');
});

test('launcher sorts by the visible short name even when the app key sorts last', async () => {
	const request = await launcherHome({
		'.epicenter/ui/tasks/index.html': '<link rel="manifest" href="m.json">',
		'.epicenter/ui/tasks/m.json': JSON.stringify({ short_name: 'Agenda' }),
	});
	const html = await (await request('/apps/')).text();
	expect(html).toMatch(/>Agenda<.*>chat</s);
});

test('the launcher explains both Home Screen choices in Safari without scripts', async () => {
	const request = await launcherHome({});
	const agent = 'Mozilla/5.0 (iPhone) Version/18.0 Mobile/15E148 Safari/604.1';
	const page = await request('/apps/', { headers: { 'user-agent': agent } });
	expect(page.headers.get('vary')).toContain('user-agent');
	const html = await page.text();
	expect(html).toContain('<summary>Add to Home Screen</summary>');
	expect(html).toContain('For a single app, open it first');
	expect(html).not.toContain('<script');
	const chrome = await request('/apps/', {
		headers: { 'user-agent': agent.replace('Version', 'CriOS') },
	});
	expect(await chrome.text()).not.toContain('<details>');
});

test("the launcher runs no script and reads no manifest outside an app's folder", async () => {
	const request = await launcherHome({
		'.epicenter/ui/tasks/index.html':
			'<link rel="manifest" href="../../../files/stolen.json">',
		'files/stolen.json': JSON.stringify({ short_name: 'Stolen' }),
	});
	const page = await request('/apps/');
	const policy = page.headers.get('content-security-policy');
	expect(policy?.split('; ')).toContain("default-src 'none'");
	expect(policy).not.toContain('script-src');
	expect(policy).not.toContain('sandbox');
	expect(await page.text()).not.toContain('Stolen');
});

test('the console opens only built pages and keeps unbuilt apps in the action directory', async () => {
	const request = await launcherHome({
		'.epicenter/ui/tasks/index.html': '<main>Tasks</main>',
	});
	const catalog = await request('/apps/home.ui/catalog.json');
	expect(await catalog.json()).toMatchObject({
		tiles: [{ app: 'tasks', name: 'tasks' }],
		apps: expect.arrayContaining([expect.objectContaining({ name: 'chat' })]),
	});
});

test('the launcher lists an app not built yet by its name', async () => {
	const request = await launcherHome({});
	const html = await (await request('/apps/')).text();
	expect(
		[...html.matchAll(/<span class="name">([a-z]+)<\/span>/g)].map((m) => m[1]),
	).toEqual(['chat', 'tasks']);
});

test('/apps redirects to the launcher, whose manifest installs every UI as one app', async () => {
	const request = await launcherHome({});
	const bare = await request('/apps');
	expect(bare.status).toBe(308);
	expect(bare.headers.get('location')).toBe('/apps/');
	expect(
		await (await request('/apps/manifest.webmanifest')).json(),
	).toMatchObject({
		start_url: '/apps/',
		scope: '/apps/',
	});
});

test('an answer is gzipped for a caller that accepts it, and its update arrives before the answer', async () => {
	const { request, release } = await setup();
	const response = await request('/actions/writing/waits', {
		...post({}),
		headers: { 'content-type': 'application/json', ...GZIP },
	});
	expect(response.headers.get('content-encoding')).toBe('gzip');
	expect(response.headers.get('vary')).toContain('accept-encoding');
	if (!response.body) throw new Error('Expected a gzipped response body');
	const decoded = createGunzip().setEncoding('utf8');
	pipeline(Readable.fromWeb(response.body), decoded, () => {});
	const chunks = decoded[Symbol.asyncIterator]();
	expect((await chunks.next()).value).toBe('{"update":"started"}\n');
	release();
	let rest = '';
	for await (const chunk of chunks) rest += chunk;
	expect(JSON.parse(rest)).toEqual({ answer: Ok('finished') });
});

test('a request abandoned before serve handles it cannot start a write', async () => {
	const { request, folder } = await setup();
	const response = await request('/actions/writing/add', {
		...post({ id: 'cancelled', body: 'Too late' }),
		signal: AbortSignal.abort(),
	});
	expect(await response.text()).toBe('');
	expect(await Bun.file(join(folder, 'data/notes/cancelled.md')).exists()).toBe(
		false,
	);
});

test("an action's signal aborts when its caller cancels the stream, gzipped or not", async () => {
	const { request, left } = await setup();
	for (const [index, headers] of [{}, GZIP].entries()) {
		const response = await request('/actions/writing/listens', {
			...post({}),
			headers: { 'content-type': 'application/json', ...headers },
		});
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		await reader.read();
		expect(left).toHaveLength(index);
		await reader.cancel();
		await Bun.sleep(10);
		expect(left).toHaveLength(index + 1);
	}
});

test("an action's signal aborts when a caller over the network abandons the call", async () => {
	const { answer, left } = await setup();
	const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: answer });
	try {
		const abandon = new AbortController();
		const heard: unknown[] = [];
		const call = postAction(
			`http://127.0.0.1:${server.port}/actions/writing/listens`,
			'{}',
			{
				headers: { ...GZIP },
				onUpdate: (update) => {
					heard.push(update);
					abandon.abort();
				},
				signal: abandon.signal,
			},
		);
		expect((await call).error?.name).toBe('Unreachable');
		expect(heard).toEqual(['listening']);
		for (let tries = 0; left.length === 0 && tries < 100; tries++)
			await Bun.sleep(10);
		expect(left).toEqual(['left']);
	} finally {
		await server.stop(true);
	}
});

test('UIs are gzipped, while images, files and callers without gzip get exact bytes', async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(dist, { recursive: true });
	await mkdir(join(folder, 'data'), { recursive: true });
	await writeFile(join(dist, 'app.js'), 'const repeated = 1;\n'.repeat(100));
	await writeFile(join(dist, 'icon.png'), 'not really a png');
	await writeFile(join(folder, 'data', 'notes.txt'), 'exact words');

	const script = await request('/apps/writing/app.js', { headers: GZIP });
	expect(script.headers.get('content-encoding')).toBe('gzip');
	const packed = await script.arrayBuffer();
	expect(packed.byteLength).toBeLessThan(2000);
	expect(new TextDecoder().decode(Bun.gunzipSync(packed))).toBe(
		'const repeated = 1;\n'.repeat(100),
	);

	for (const [path, headers] of [
		['/apps/writing/icon.png', GZIP],
		['/files/data/notes.txt', GZIP],
		['/apps/writing/app.js', {}],
		['/apps/writing/app.js', { 'accept-encoding': 'gzip;q=0' }],
		['/apps/writing/app.js', { ...GZIP, range: 'bytes=0-4' }],
	] as const) {
		const plain = await request(path, { headers });
		expect(plain.headers.get('content-encoding')).toBeNull();
	}
});

test("an app's page cannot leave its built folder", async () => {
	const { folder, request } = await setup();
	await mkdir(built(folder, 'writing'), { recursive: true });
	await writeFile(join(folder, '.env'), 'SECRET=1');
	for (const up of ['..%2F..%2F..%2F', '..%2F..%2F..%2F..%2F'])
		expect((await request(`/apps/writing/${up}.env`)).status).toBe(404);
});

/** A home with one of each kind of file `/files/` treats differently. */
async function setupFiles() {
	const { folder, request } = await setup();
	for (const [path, content] of Object.entries({
		'.env': 'SECRET',
		'.git/config': 'SECRET',
		'.epicenter/apps/mail/google.md': 'SECRET',
		'data/.tmp/x.txt': 'SECRET',
		'apps/a/node_modules/x.js': 'SECRET',
		'.agents/skills/a/SKILL.md': 'skill',
		'apps/a/index.ts': 'one\n<b>two</b>\n',
		'data/a b#c?.md': 'é\n',
		'data/page.html': '<script>1</script>',
		'data/voice.mp3': '<script>1</script>',
		'data/image.svg': '<svg/>',
		'data/film.mp4': new Uint8Array([0, 1, 2, 3]),
		'data/mock/a.js': '1',
		'apps/a/ui/App.svelte': '<p>hi</p>',
		'data/talk.srt': '1',
		'data/report.docx': '1',
	})) {
		await mkdir(join(folder, path, '..'), { recursive: true });
		await writeFile(join(folder, path), content);
	}
	const open = (path: string) => request(`/files/${path}`);
	return { folder, request, open };
}

test('/files/ sends a file as it is, with a type the browser shows', async () => {
	const { request, open } = await setupFiles();
	for (const [path, type] of [
		['data/a%20b%23c%3F.md', 'text/markdown; charset=utf-8'],
		['apps/a/ui/App.svelte', 'text/plain; charset=utf-8'],
		['data/talk.srt', 'text/plain; charset=utf-8'],
		['apps/a/index.ts', 'text/javascript;charset=utf-8'],
		['data/film.mp4', 'video/mp4'],
		[
			'data/report.docx',
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		],
	] as const)
		expect([path, (await open(path)).headers.get('content-type')]).toEqual([
			path,
			type,
		]);
	expect(await (await open('data/a%20b%23c%3F.md')).text()).toBe('é\n');
	expect(await (await open('.agents/skills/a/SKILL.md')).text()).toBe('skill');
	for (const method of ['PUT', 'POST', 'DELETE'])
		expect((await request('/files/data/film.mp4', { method })).status).toBe(
			405,
		);
	expect((await request('/data/film.mp4')).status).toBe(404);
});

test('/files/ lists a folder without its hidden names', async () => {
	const { open } = await setupFiles();
	expect((await open('data')).headers.get('location')).toBe('/files/data/');
	const root = await (await open('')).text();
	expect(root).toContain('href="./.agents/"');
	expect(root).toContain('href="./data/"');
	for (const hidden of ['.env', '.git', '.epicenter'])
		expect(root).not.toContain(`href="./${hidden}`);
	const data = await (await open('data/')).text();
	expect(data).toContain('href="./a%20b%23c%3F.md"');
	expect(data).not.toContain('.tmp');
});

test('/files/ shows no hidden file, by name, by traversal or through a link', async () => {
	const { folder, open } = await setupFiles();
	const outside = await mkdtemp(join(tmpdir(), 'epicenter-outside-'));
	homes.push(outside);
	await mkdir(join(outside, '.ssh'));
	await writeFile(join(outside, '.ssh/id'), 'SECRET');
	await writeFile(join(outside, 'skill.md'), 'shared');
	await symlink(join(folder, '.env'), join(folder, 'data/env'));
	await symlink(join(folder, '.epicenter'), join(folder, 'data/state'));
	await symlink(join(outside, '.ssh'), join(folder, 'data/ssh'));
	await symlink(outside, join(folder, 'data/outside'));
	for (const path of [
		'.env',
		'.ENV',
		'%2Eenv',
		'data/..%2F.env',
		'data%2F..%2F.env',
		'..%2F',
		'%2F..%2F.env',
		'data%5C..%5C.env',
		'.git/config',
		'.epicenter/apps/mail/google.md',
		'data/.tmp/x.txt',
		'apps/a/node_modules/x.js',
		'apps/a/NODE_MODULES/x.js',
		'data/env',
		'data/state/apps/mail/google.md',
		'data/ssh/id',
		'data/outside/.ssh/id',
		'.env%00.md',
		'%E0%A4%A',
		'absent.md',
	]) {
		const response = await open(path);
		expect([path, response.status]).toEqual([path, 404]);
	}
	expect(await (await open('data/outside/skill.md')).text()).toContain(
		'shared',
	);
});

test('/files/ lets native players open media while blocking file scripts', async () => {
	const { open } = await setupFiles();
	for (const path of ['data/film.mp4', 'data/voice.mp3']) {
		const { headers } = await open(path);
		expect(headers.get('content-security-policy')).toBe(
			"script-src 'none'; object-src 'none'; frame-ancestors 'self'",
		);
		expect(headers.get('x-content-type-options')).toBe('nosniff');
	}
});

test('/files/ gives scripts an origin of their own, which cannot call an action', async () => {
	const { request, open } = await setupFiles();
	for (const path of [
		'data/page.html',
		'data/image.svg',
		'data/mock/a.js',
		'data/a%20b%23c%3F.md',
		'apps/a/ui/App.svelte',
		'data/',
	]) {
		const { headers } = await open(path);
		const policy = headers.get('content-security-policy');
		expect(policy).toContain('sandbox allow-scripts;');
		expect(policy).not.toContain('allow-same-origin');
		expect(headers.get('x-content-type-options')).toBe('nosniff');
	}
	// What a page on an origin of its own sends with a call.
	const call = await request('/actions/writing/send', {
		method: 'POST',
		body: '{}',
		headers: { origin: 'null' },
	});
	expect(call.status).toBe(403);
});

test('the built-in browser discovers apps without calling actions or reading collections', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-browser-'));
	homes.push(folder);
	const { books } = defineData(folder, {
		books: { description: 'Book', fields: { title: field.text() } },
	});
	await books.create('one', { title: 'An old export' });
	let reads = 0;
	const program = programOf(
		defineEpicenter({
			actions: {
				sample: {
					description: 'No UI',
					actions: {
						list: defineAction({
							description: 'An action named list',
							input: {},
							run: () => {
								throw Error('never called');
							},
						}),
					},
				},
			},
			data: {
				archive: books,
				books: {
					description: books.description,
					fields: books.fields,
					async list() {
						reads++;
						return [
							Ok({ id: 'one', body: 'live' }),
							Err({ name: 'Misfit', message: 'Unreadable record' }),
						];
					},
				},
			},
		}),
		folder,
	);
	const serve = createHandler({ folder, port: 4747 }, program);
	const root = 'http://127.0.0.1:4747/';
	const request = (
		path: string,
		headers: Record<string, string> = {},
		method = 'GET',
	) =>
		serve(
			new Request(root + path, {
				method,
				headers: { host: '127.0.0.1:4747', ...headers },
			}),
		);
	expect(
		(await request('', { accept: 'text/html' })).headers.get('location'),
	).toBe('/apps/home.ui/');
	expect((await request('', { accept: 'text/event-stream' })).status).toBe(405);
	const reader = { 'x-epicenter-read': 'collection' };
	expect((await request('apps/home.ui/data/books')).status).toBe(403);
	const catalog = await request('apps/home.ui/catalog.json');
	expect(catalog.headers.get('content-security-policy')).toBe('sandbox');
	expect(await catalog.json()).toMatchObject({
		tiles: [],
		apps: [{ name: 'sample', actions: [{ name: 'list' }] }],
		collections: [
			{ name: 'archive', fields: ['title'] },
			{ name: 'books', fields: ['title'] },
		],
	});
	expect(
		(await request('apps/home.ui/data/books', reader, 'POST')).status,
	).toBe(405);
	expect((await request('apps/home.ui/data/constructor', reader)).status).toBe(
		404,
	);
	expect(reads).toBe(0);
	expect(
		await (await request('apps/home.ui/data/books', reader)).json(),
	).toEqual([
		{ data: { id: 'one', body: 'live' }, error: null },
		{ data: null, error: { name: 'Misfit', message: 'Unreadable record' } },
	]);
	expect(reads).toBe(1);
	expect(
		await (await request('apps/home.ui/data/archive', reader)).json(),
	).toMatchObject([{ data: { title: 'An old export' } }]);
});

test('the browser lists folders under the file rules and never serves their bytes as code', async () => {
	const request = await launcherHome({
		'data/books/a #1.md': 'Sun',
		'data/books/.private': 'Moon',
		'data/books/node_modules/lib.js': 'Moon',
		'.epicenter/ui/home.ui/assets/injected.js': 'alert(1)',
	});
	expect(
		await (await request('/apps/home.ui/folders/data/books/')).json(),
	).toEqual([{ name: 'a #1.md', folder: false }]);
	for (const path of [
		'folders/data/books/node_modules/',
		'folders/.epicenter/',
		'folders/data/books/a%20%231.md/',
		'assets/injected.js',
		'assets/..%2fuser.js',
	]) {
		const missing = await request('/apps/home.ui/' + path);
		expect(missing.status).toBe(404);
		expect(missing.headers.get('content-security-policy')).toBe('sandbox');
	}
});

test('the console recognizes aliases without hints and keeps independent definitions separate', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-browser-'));
	homes.push(folder);
	const hints = {
		title: 'Transcribe',
		confirm: { label: 'Transcribe', warning: 'Audio goes to a provider.' },
	};
	const make = () =>
		defineAction({
			description: 'Speech',
			console: hints,
			input: {},
			run: () => Ok(null),
		});
	const shared = make();
	const save = defineAction({
		description: 'Save',
		input: {},
		run: () => Ok(null),
	});
	const apps = {
		one: { description: 'one', actions: { transcribe: shared, save } },
		two: {
			description: 'two',
			actions: {
				transcribe: shared,
				write: save,
				list: defineAction({
					readOnly: true,
					console: { confirm: { label: 'List' } },
					description: 'List',
					input: {},
					run: () => Ok([]),
				}),
			},
		},
		three: { description: 'three', actions: { transcribe: make() } },
	};
	const program = programOf(defineEpicenter({ actions: apps }), folder);
	const serve = createHandler({ folder, port: 4747 }, program);
	const request = (path: string) =>
		serve(
			new Request(`http://127.0.0.1:4747/${path}`, {
				headers: { host: '127.0.0.1:4747' },
			}),
		);
	const catalog = await (await request('apps/home.ui/catalog.json')).json();
	expect(catalog).not.toHaveProperty([
		'presentation',
		'three.transcribe',
		'shared',
	]);
	expect(catalog).toMatchObject({
		presentation: {
			'one.transcribe': { title: 'Transcribe' },
			'two.write': { shared: 'one.save' },
			'two.transcribe': {
				title: 'Transcribe',
				shared: 'one.transcribe',
				confirm: hints.confirm,
			},
			'two.list': { readOnly: true, confirm: { label: 'List' } },
			'three.transcribe': { title: 'Transcribe' },
		},
	});
	const listing = await (await request('actions/')).json();
	expect(listing).not.toHaveProperty('presentation');
	expect(listing).toHaveProperty('apps.length', 3);
});

test('private files revalidate across encodings and ranges keep native bytes', async () => {
	const { folder, request } = await setup();
	const path = '/files/example.md';
	await writeFile(join(folder, 'example.md'), 'example '.repeat(500));
	const res = await request(path, { headers: GZIP });
	expect(res.headers.get('content-encoding')).toBe('gzip');
	expect(res.headers.get('cache-control')).toBe('private, no-cache');
	expect(Bun.gunzipSync(await res.arrayBuffer()).length).toBe(4000);
	const headers = { 'if-none-match': res.headers.get('etag')! };
	const same = await request(path, { headers });
	expect(same.status).toBe(304);
	expect(same.headers.get('vary')).toContain('accept-encoding');
	expect(same.headers.get('content-security-policy')).toContain('sandbox');
	expect(await same.text()).toBe('');
	const plain = await request(path, {
		headers: { ...GZIP, range: 'bytes=0-5' },
	});
	expect(plain.headers.get('content-encoding')).toBeNull();
	await writeFile(join(folder, 'example.md'), 'updated');
	expect(await (await request(path, { headers })).text()).toBe('updated');
});

test('Bun serves a real byte range even when gzip is accepted', async () => {
	const { folder, request } = await setup();
	await writeFile(join(folder, 'large.txt'), 'abcdef'.repeat(1000));
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: (req) =>
			request('/files/large.txt', { headers: Object.fromEntries(req.headers) }),
	});
	try {
		const res = await fetch(server.url, {
			headers: { range: 'bytes=1-3', ...GZIP },
		});
		expect(res.status).toBe(206);
		expect(res.headers.get('content-range')).toBe('bytes 1-3/6000');
		expect(await res.text()).toBe('bcd');
	} finally {
		server.stop(true);
	}
});

test('File views keep file checks and leave the original bytes alone', async () => {
	const { folder, request } = await setup();
	await writeFile(join(folder, 'a b.md'), '<a>');
	await writeFile(join(folder, '.hidden.md'), 'hidden');
	await symlink('.hidden.md', join(folder, 'link.md'));
	const file = '/files/a%20b.md';
	expect(await (await request(file)).text()).toBe('<a>');
	const rendered = await request(file + '?view=source');
	expect(rendered.headers.get('content-security-policy')).toStartWith(
		'sandbox;',
	);
	expect(rendered.headers.get('etag')).toBeNull();
	expect(await rendered.text()).toBe('a b.md:&lt;a&gt;');
	expect((await request(file + '?view=unknown')).status).toBe(400);
	expect((await request('/files/link.md?view=source')).status).toBe(404);
	await writeFile(join(folder, 'large.csv'), 'a'.repeat(512001));
	expect(await (await request('/files/large.csv?view=size')).json()).toBe(
		512001,
	);
	expect((await request('/files/large.csv?view=unknown')).status).toBe(400);
});

test('homes without views leave query parameters to the file', async () => {
	const { folder, request } = await setup({ withViews: false });
	await writeFile(join(folder, 'a.html'), 'raw');
	expect(await (await request('/files/a.html?view=list')).text()).toBe('raw');
});

test('named views compose across file types without taking over response policy', async () => {
	const { folder, request } = await setup();
	await writeFile(join(folder, 'notes.csv'), 'original');
	const url = '/files/notes.csv?view=';
	const info = await request(url + 'info&q=yes');
	expect(info.status).toBe(201);
	expect(await info.json()).toEqual({ name: 'info', query: 'yes' });
	expect(info.headers.get('content-type')).toContain('application/json');
	expect(info.headers.get('set-cookie')).toBeNull();
	expect(info.headers.get('cache-control')).toContain('no-store');
	expect(info.headers.get('content-security-policy')).toStartWith('sandbox;');
	for (const name of ['', 'constructor', '__proto__', 'skip'])
		expect((await request(url + name)).status).toBe(400);
	for (const name of ['broken', 'redirect', 'partial']) {
		const response = await request(url + name);
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain('private');
	}
});
