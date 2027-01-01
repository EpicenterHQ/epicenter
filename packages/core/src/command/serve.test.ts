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
import { defineEpicenter } from '../epicenter.js';
import { field } from '../field.js';
import { staticFiles } from './files.js';
import { mcpHandler } from './mcp.js';
import { programOf } from './program.js';
import { createHandler, serveHome } from './serve.js';

const homes: string[] = [];

/** What `import page from '<path>'` gives an app: the page's path, as Bun answers it. */
const page = (index: string) => ({ index }) as HTMLBundle;

/** Where `epicenter build` puts `app`'s UI in the home `folder`. */
const built = (folder: string, app: string) =>
	join(folder, '.epicenter', 'build', app);
afterEach(async () => {
	for (const home of homes.splice(0))
		await rm(home, { recursive: true, force: true });
});

/** A home whose program is made here rather than imported, with its data in a temporary folder. */
async function setup() {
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
			await mkdir(join(folder, 'data/notes'), { recursive: true });
			const saved = await notes.write(id, {
				base: null,
				next: { fields: { kind: 'thought' }, body },
			});
			return saved.error
				? Err(saved.error)
				: Ok({ path: 'data/notes/' + id + '.md', id, kind: 'thought', body });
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
	const files = staticFiles(folder, {
		prefix: '/files/',
		allowDotfiles: ['.agents'],
		list: true,
	});
	const mcp = mcpHandler({
		writing: { add, fail, fake, tag, big, sly, hostile, bare },
	});
	const program = programOf(
		defineEpicenter({
			origin: 'https://studio.example.com:4747',
			ui: {
				'/writing': page(join(folder, 'apps', 'writing', 'ui', 'index.html')),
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
			fetch: (request) => {
				const { pathname } = new URL(request.url);
				if (pathname === '/mcp') return mcp(request);
				if (pathname === '/files' || pathname.startsWith('/files/'))
					return files(request);
				return undefined;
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

test('a refused call leaves one record with its whole error, like a run', async () => {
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
		error: { name: 'NotStarted', message: 'There is no app "nope"' },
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
	const rootPost = await request('/', { method: 'POST' });
	expect(rootPost.status).toBe(404);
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

test('the guards refuse foreign hosts and origins, and another home (proxy-agnostic)', async () => {
	const { request } = await setup();
	const statuses = async (headers: Record<string, string>) =>
		(await request('/actions/', { headers })).status;
	expect(await statuses({})).toBe(200);
	expect(await statuses({ host: 'evil.example' })).toBe(403);
	expect(await statuses({ host: 'laptop.tail1234.ts.net' })).toBe(403);
	expect(await statuses({ host: 'studio.example.com:4747' })).toBe(200);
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
		ui: [],
		problem: 'epicenter.ts did not load: boom',
	});
	expect((await request('/tasks/')).status).toBe(404);
	expect((await request('/files/')).status).toBe(404);
	expect((await request('/mcp', { method: 'POST' })).status).toBe(404);
	const [line] = await lines(await request('/actions/a/b', post({})));
	expect(line.answer.error.message).toContain('boom');
});

test('HTTP exposes no restart endpoint; restart is local Unix-socket only', async () => {
	const { request } = await setup();
	const response = await request('/serve/restart', { method: 'POST' });
	expect(response.status).toBe(404);
	expect(response.headers.get('content-security-policy')).toBe('sandbox');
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
	await writeFile(join(folder, '.epicenter', 'build', 'secret.txt'), 'outside');

	const index = await request('/writing/');
	expect(index.status).toBe(200);
	expect(index.headers.get('content-type')).toContain('text/html');
	expect(index.headers.get('content-security-policy')).toContain(
		"frame-ancestors 'self'",
	);
	expect(await index.text()).toBe('<h1>Writing</h1>');
	expect(await (await request('/writing/fonts/my%20font.woff2')).text()).toBe(
		'font',
	);

	expect(index.headers.has('cross-origin-opener-policy')).toBe(false);
	await writeFile(join(dist, 'cross-origin-isolated'), '');
	await writeFile(join(dist, 'worker.js'), '');
	for (const asset of ['', 'worker.js']) {
		const { headers } = await request('/writing/' + asset);
		expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
		expect(headers.get('cross-origin-embedder-policy')).toBe('require-corp');
		expect(headers.get('content-security-policy')).toContain(
			"script-src 127.0.0.1:4747/writing/ 'wasm-unsafe-eval'",
		);
	}

	const bare = await request('/writing');
	expect(bare.status).toBe(308);
	expect(bare.headers.get('location')).toBe('/writing/');

	const status = async (path: string) => (await request(path)).status;
	expect(await status('/writing/..%2Fsecret.txt')).toBe(404);
	expect(await status('/writing/%')).toBe(404);
	expect(await status('/writing/fonts')).toBe(404);
	expect(await status('/writing/missing.js')).toBe(404);
	expect(await status('/nobody/')).toBe(404);
	expect((await request('/writing/', { method: 'POST' })).status).toBe(405);
});

test("a UI's scripts come only from its own folder, and every other answer is sandboxed", async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(dist, { recursive: true });
	await writeFile(join(dist, 'index.html'), '<h1>Writing</h1>');
	await writeFile(join(folder, 'page.html'), '<script>hi</script>');

	const policy = (await request('/writing/')).headers.get(
		'content-security-policy',
	);
	expect(policy?.split('; ')).toEqual([
		"frame-ancestors 'self'",
		'script-src 127.0.0.1:4747/writing/',
		"object-src 'none'",
		"base-uri 'none'",
	]);
	for (const [path, init] of [
		['/actions/', {}],
		['/actions/writing/add', post({ id: 'a', body: 'x' })],
		['/nowhere', {}],
		['/writing/missing.js', {}],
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
	expect(await (await request('/writing/same.js')).text()).toBe('ok');
	expect((await request('/writing/out.html')).status).toBe(404);
	expect((await request('/writing/records/attachment.html')).status).toBe(404);
});

test('a build that is a link to the records is refused', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-serve-'));
	homes.push(folder);
	const dist = built(folder, 'a');
	await mkdir(join(folder, '.epicenter', 'build'), { recursive: true });
	await mkdir(join(folder, 'data'));
	await writeFile(join(folder, 'data', 'index.html'), '<script>steal</script>');
	const program = programOf(
		defineEpicenter({
			ui: { '/a': page(join(folder, 'apps', 'a', 'ui', 'index.html')) },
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
		new Request('http://127.0.0.1:4747/a/', {
			headers: { host: '127.0.0.1:4747' },
		}),
	);
	expect(response.status).toBe(404);
});

test('an app not built yet answers how to build it', async () => {
	const { request } = await setup();
	const response = await request('/writing/');
	expect(response.status).toBe(404);
	expect(response.headers.get('content-security-policy')).toBe('sandbox');
	expect(await response.text()).toBe(
		'/writing has no build yet. Run: epicenter build /writing\n',
	);
});

test('a rebuild shows on the next request, with no restart', async () => {
	const { folder, request } = await setup();
	const dist = built(folder, 'writing');
	await mkdir(dist, { recursive: true });
	await writeFile(join(dist, 'index.html'), 'first');
	expect(await (await request('/writing/')).text()).toBe('first');
	await rm(dist, { recursive: true });
	await mkdir(dist);
	await writeFile(join(dist, 'index.html'), 'second');
	expect(await (await request('/writing/')).text()).toBe('second');
});

test('a Host that would add a script source gets none', async () => {
	const { folder, request } = await setup();
	await mkdir(built(folder, 'writing'), { recursive: true });
	await writeFile(join(built(folder, 'writing'), 'index.html'), 'w');
	const res = await request('/writing/', {
		headers: { host: 'evil.example;studio.example.com:4747' },
	});
	expect(res.status).toBe(403);
	expect(res.headers.get('content-security-policy')).toBe('sandbox');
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
		new Request('http://127.0.0.1:4747/quiet/', {
			headers: { host: '127.0.0.1:4747' },
		}),
	);
	expect(response.status).toBe(404);
});

const GZIP = { 'accept-encoding': 'gzip' };

/** A home of three apps, two with a UI, whose build folders `files` fills. */
async function launcherHome(
	files: Record<string, string>,
	customFetch?: (request: Request) => Response | undefined,
) {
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
				ui: { '/tasks': ui('tasks'), '/chat': ui('chat') },
				actions: {
					tasks: { description: 'Things to do', actions: {} },
					quiet: { description: 'No UI', actions: {} },
					chat: { description: 'Talk', actions: {} },
				},
				...(customFetch ? { fetch: customFetch } : {}),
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

test('root and nested mounts coexist with actions and custom fetch without sharing build directories', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-mount-'));
	homes.push(folder);
	const ui = page(join(folder, 'ui', 'index.html'));
	for (const key of ['_root', 'agents', 'agents+pi']) {
		await mkdir(join(folder, '.epicenter/build', key), { recursive: true });
		await writeFile(join(folder, '.epicenter/build', key, 'index.html'), key);
	}
	const program = programOf(
		defineEpicenter({
			actions: {},
			ui: { '/': ui, '/agents': ui, '/agents/pi': ui },
			fetch: () => new Response('custom'),
		}),
		folder,
	);
	const answer = createHandler({ folder, port: 4747 }, program);
	const get = (path: string) =>
		answer(
			new Request('http://localhost:4747' + path, {
				headers: { host: 'localhost:4747' },
			}),
		);
	const root = await get('/');
	expect(await root.text()).toBe('_root');
	expect(root.headers.get('content-security-policy')).toContain(
		'script-src localhost:4747/assets/',
	);
	expect(await (await get('/agents/')).text()).toBe('agents');
	expect(await (await get('/agents/pi/')).text()).toBe('agents+pi');
	expect((await get('/agents/pi?q=1')).headers.get('location')).toBe(
		'/agents/pi/?q=1',
	);
	expect((await get('/agents/pi/missing.js')).status).toBe(404);
	expect((await get('/assets/missing.js')).status).toBe(404);
	expect(await (await get('/files/test.js')).text()).toBe('custom');
	expect(await (await get('/agents-other')).text()).toBe('custom');
	expect(await (await get('/actions/')).json()).toMatchObject({
		apps: [],
		ui: ['/', '/agents', '/agents/pi'],
	});
});

test('listing exposes mount paths independently of action groups', async () => {
	const request = await launcherHome({});
	const listing = (await (await request('/actions/')).json()) as {
		ui: string[];
		apps: { name: string }[];
	};
	expect(listing.ui).toEqual(['/tasks', '/chat']);
	expect(listing.apps.map((group) => group.name)).toEqual([
		'tasks',
		'quiet',
		'chat',
	]);
	expect((await request('/')).status).toBe(404);
	expect((await request('/apps/')).status).toBe(404);
});

test('fetch escape hatch handles redirects and custom routes inside the fail-closed sandbox', async () => {
	const request = await launcherHome({}, (req) => {
		const { pathname } = new URL(req.url);
		if (pathname === '/')
			return new Response(null, {
				status: 302,
				headers: { location: '/tasks/' },
			});
		if (pathname === '/hello')
			return new Response('<h1>Hi</h1>', {
				headers: { 'content-type': 'text/html' },
			});
		return undefined;
	});
	const root = await request('/');
	expect(root.status).toBe(302);
	expect(root.headers.get('location')).toBe('/tasks/');
	expect(root.headers.get('vary')).toBeNull();

	const hello = await request('/hello');
	expect(hello.status).toBe(200);
	expect(await hello.text()).toBe('<h1>Hi</h1>');
	// Custom HTML routes without an explicit CSP are sandboxed by default.
	expect(hello.headers.get('content-security-policy')).toBe('sandbox');
	// Guards still block foreign hosts before fetch runs.
	expect(
		(await request('/hello', { headers: { host: 'evil.example' } })).status,
	).toBe(403);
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

	const script = await request('/writing/app.js', { headers: GZIP });
	expect(script.headers.get('content-encoding')).toBe('gzip');
	const packed = await script.arrayBuffer();
	expect(packed.byteLength).toBeLessThan(2000);
	expect(new TextDecoder().decode(Bun.gunzipSync(packed))).toBe(
		'const repeated = 1;\n'.repeat(100),
	);

	for (const [path, headers] of [
		['/writing/icon.png', GZIP],
		['/files/data/notes.txt', GZIP],
		['/writing/app.js', {}],
		['/writing/app.js', { 'accept-encoding': 'gzip;q=0' }],
		['/writing/app.js', { ...GZIP, range: 'bytes=0-4' }],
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
		expect((await request(`/writing/${up}.env`)).status).toBe(404);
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
		await server.stop(true);
	}
});
