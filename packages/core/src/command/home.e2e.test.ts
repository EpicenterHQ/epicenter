/**
 * One home, end to end: an `epicenter.ts` that
 * composes one app, `epicenter serve` running in it, and the command
 * calling an action that writes a Markdown record.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test';
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { actionBody } from '../blob.js';
import { HOME_HEADER, postAction } from '../call.js';

setDefaultTimeout(30_000);

const bin = resolve(import.meta.dir, 'bin.ts');
const library = resolve(import.meta.dir, '..', '..');

const EPICENTER_TS = `import { defineData, defineEpicenter, field } from '@epicenter/core';
import { mcpHandler } from '@epicenter/core/mcp';
import { writing } from './apps/writing';
import * as tools from './tools';

export const data = defineData(import.meta.dir, {
	notes: {
		description: 'writing note',
		fields: { kind: field.select(['thought', 'quote', 'link']) },
	},
});
export type Data = typeof data;

const group = writing(data);
const mcp = mcpHandler({
	writing: { add: group.add, talk: group.talk },
});

export default defineEpicenter({
	actions: { writing: group, tools },
	fetch: (request) =>
		new URL(request.url).pathname === '/mcp' ? mcp(request) : undefined,
});
`;

const WRITING_TS = `import { defineAction, field, timeId, type ActionContext, Ok } from '@epicenter/core';
import { Type } from ${JSON.stringify(import.meta.resolve('typebox'))};
import type { Data } from '../../epicenter';

export function writing({ notes }: Data) {
	const add = defineAction({
		description: 'Save a thought, quote or link, named by the time',
		input: {
			body: field.text({ pattern: '\\\\S' }),
			kind: Type.Optional(field.select(['thought', 'quote', 'link'])),
		},
		run: async ({ body, kind = 'thought' }, { update }: ActionContext<string>) => {
			update('saving');
			const id = timeId();
			const saved = await notes.write(id, { base: null, next: { fields: {kind}, body } });
			return saved.error ? saved : Ok({id,kind,body});
		},
	});
	const read = defineAction({
		description: 'Count bytes',
		input: { clip: field.blob({maxBytes: 4}), n: Type.Optional(field.integer()) },
		run: async ({clip, n}) => Ok({bytes:[...await clip.bytes()],type:clip.type,n}),
	});
	const talk = defineAction({
		description: 'Answer a line',
		input: { text: field.text(), clip: Type.Optional(field.blob()), files: Type.Optional(field.files({maxItems:2, maxBytes:4})) },
		run: ({ text, clip }) => Ok({text, size:clip?.size}),
	});
	const upload = defineAction({
		description: 'Read each named file',
		input: { files: field.files({maxItems:2, maxBytes:4}) },
		async run({files}) {return Ok(await Promise.all(files.map(async f=>[f.name,await f.text(),f.type])));},
	});
	return { add, read, talk, upload };
}
`;

/** A port nothing listens on now. */
async function freePort() {
	const probe = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: () => new Response(),
	});
	const { port } = probe;
	await probe.stop(true);
	return port;
}

let home: string;
let url: string;
let serve: ReturnType<typeof Bun.spawn>;

/** Run the command in the home, as a person would. */
function epicenter(...args: string[]) {
	return command(args);
}
async function command(args: string[], stdin?: Uint8Array<ArrayBuffer>) {
	return invoke(home, ['--port', new URL(url).port, ...args], stdin);
}

async function invoke(
	cwd: string,
	args: string[],
	stdin?: Uint8Array<ArrayBuffer>,
) {
	const run = Bun.spawn(['bun', bin, ...args], {
		cwd,
		stdin,
		stdout: 'pipe',
		stderr: 'pipe',
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(run.stdout).text(),
		new Response(run.stderr).text(),
		run.exited,
	]);
	return { stdout, stderr, code };
}

beforeAll(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), 'epicenter-e2e-')));
	const port = await freePort();
	url = `http://127.0.0.1:${port}/`;
	await writeFile(join(home, 'epicenter.ts'), EPICENTER_TS);
	await writeFile(
		join(home, 'tools.ts'),
		`
		import { defineAction, Ok } from '@epicenter/core';
		const check = defineAction({description: 'Check status', run: () => Ok('ready')});
		export { check as 'check-status' };
	`,
	);
	await mkdir(join(home, 'data', 'notes'), { recursive: true });
	await mkdir(join(home, 'apps', 'writing'), { recursive: true });
	await writeFile(join(home, 'apps', 'writing', 'index.ts'), WRITING_TS);
	// What `bun install` gives a home, without the network.
	await mkdir(join(home, 'node_modules', '@epicenter'), { recursive: true });
	await symlink(library, join(home, 'node_modules', '@epicenter', 'core'));
	const server = Bun.spawn(['bun', bin, '--port', String(port), 'serve'], {
		cwd: home,
		stdout: 'ignore',
		stderr: 'pipe',
	});
	serve = server;
	// Serve says where it listens once it has loaded the program.
	const reader = server.stderr.getReader();
	const decoder = new TextDecoder();
	let said = '';
	while (!said.includes('Listening on')) {
		const { done, value } = await reader.read();
		if (done) throw new Error(`serve stopped before listening:\n${said}`);
		said += decoder.decode(value, { stream: true });
	}
	// Keep draining serve's run records so its pipe never fills.
	void (async () => {
		while (!(await reader.read()).done);
	})();
});

afterAll(async () => {
	serve?.kill('SIGTERM');
	await serve?.exited;
	await rm(home, { recursive: true, force: true });
});

test('serve loads an ESM namespace and CLI calls its named export without input', async () => {
	const result = await epicenter('tools', 'check-status');
	expect(result.code).toBe(0);
	expect(result.stdout).toContain('ready');
});

test('epicenter lists the namespaces serve loaded', async () => {
	const { stdout, code } = await epicenter();
	expect(code).toBe(0);
	expect(stdout).toContain('writing  add, read, talk, upload');
	const app = await epicenter('writing');
	expect(app.stdout).toContain(
		'add     Save a thought, quote or link, named by the time (body, kind?)',
	);
});

test('epicenter writing add runs the action in serve and writes the Markdown record', async () => {
	const { stdout, stderr, code } = await epicenter(
		'writing',
		'add',
		'{"body":"Fares to Tokyo drop in late March"}',
	);
	expect(code).toBe(0);
	expect(stderr).toBe('"saving"\n');
	const record = JSON.parse(stdout);
	expect(record).toMatchObject({
		kind: 'thought',
		body: 'Fares to Tokyo drop in late March',
	});
	const files = await readdir(join(home, 'data', 'notes'));
	expect(files).toEqual([`${record.id}.md`]);
	expect(
		await readFile(join(home, 'data', 'notes', files[0] ?? ''), 'utf8'),
	).toBe('---\nkind: "thought"\n---\nFares to Tokyo drop in late March');
});

test('--url lists and calls a home from outside its folder, including files and updates', async () => {
	const origin = new URL(url).origin;
	const outside = tmpdir();
	const args = ['--url', url];
	const listing = await invoke(outside, args);
	expect(listing.code).toBe(0);
	expect(listing.stdout).toContain(`Home: ${origin} (epicenter `);
	expect(listing.stdout).toContain(
		`Run: epicenter --url ${origin} <namespace>`,
	);
	const app = await invoke(outside, [...args, 'writing']);
	expect(app.stdout).toContain(
		`Run: epicenter --url ${origin} writing <action>`,
	);
	const saved = await invoke(outside, [
		...args,
		'writing',
		'add',
		'{"body":"From my laptop"}',
	]);
	expect(saved.code).toBe(0);
	expect(saved.stderr).toBe('"saving"\n');
	expect(JSON.parse(saved.stdout).body).toBe('From my laptop');
	const upload = await invoke(
		outside,
		[...args, 'writing', 'read', '--file', 'clip', '-'],
		Uint8Array.of(0, 255),
	);
	expect(upload.code).toBe(0);
	expect(JSON.parse(upload.stdout).bytes).toEqual([0, 255]);
	const missing = await invoke(outside, [...args, 'writing', 'unknown']);
	expect(missing.code).toBe(2);
	expect(missing.stderr).toContain(`${origin}: `);
	expect(missing.stderr).toContain(`Run: epicenter --url ${origin} writing`);
});

test('--url refuses ambiguous targets and local commands before contacting serve', async () => {
	for (const args of [
		['--url'],
		['--url', 'http://studio.example'],
		['--url', 'https://user:secret@studio.example'],
		['--url', `${url}actions/`],
		['--url', `${url}?secret`],
		['--url', `${url}#fragment`],
		['--url', url, '--port', '4747'],
		['--port', '4747', '--url', url],
		['--url', url, '--url', url],
		['--url', url, 'build'],
		['--url', url, 'serve'],
		['--url', url, 'serve', 'restart'],
		['--url', url, 'serve', 'check'],
	]) {
		const result = await invoke(tmpdir(), args);
		expect(result.code).toBe(2);
		expect(result.stderr).toContain('--url');
		expect(result.stderr).not.toContain('secret');
	}
});

test('--url sends no local path and follows no redirects, even inside a home', async () => {
	const requests: [string, string | null][] = [];
	const proxy = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			requests.push([path, request.headers.get(HOME_HEADER)]);
			return path === '/elsewhere'
				? new Response('unexpected')
				: Response.redirect(new URL('/elsewhere', request.url).href, 307);
		},
	});
	try {
		const args = ['--url', proxy.url.href];
		for (const words of [[], ['writing', 'talk', '{"text":"hello"}']]) {
			const result = await invoke(home, [...args, ...words]);
			expect(result.code).toBe(1);
			expect(result.stderr).toContain('307');
		}
		expect(requests).toEqual([
			['/actions/', null],
			['/actions/writing/talk', null],
		]);
	} finally {
		await proxy.stop(true);
	}
});

test('an input serve refuses exits 2 and writes nothing', async () => {
	const before = await readdir(join(home, 'data', 'notes'));
	const { stderr, code } = await epicenter('writing', 'add', '{"body":"  "}');
	expect(code).toBe(2);
	expect(stderr).toContain('body');
	expect(await readdir(join(home, 'data', 'notes'))).toEqual(before);
});

test('a second serve refuses the home before it runs app code', async () => {
	const { stderr, code } = await epicenter('serve');
	expect(code).toBe(2);
	expect(stderr).toContain('Epicenter is already running for this home');
});

test('one blob field accepts CLI files and multipart HTTP, rejecting encoded JSON', async () => {
	const bytes = [0, 255, 13, 10];
	const path = join(home, 'sample');
	await writeFile(path, Uint8Array.from(bytes));
	const cli = await epicenter(
		'writing',
		'read',
		'{"n":2}',
		'--file',
		'clip',
		path,
	);
	expect(cli.code).toBe(0);
	expect(JSON.parse(cli.stdout)).toMatchObject({ bytes, n: 2 });
	const endpoint = `${url}actions/writing/read`;
	const post = (clip: unknown) =>
		postAction(endpoint, actionBody({ clip, n: 2 }));
	const file = new File([Uint8Array.from(bytes)], 'private.mp4', {
		type: 'audio/mp4',
	});
	expect((await post(file)).data).toEqual({ bytes, n: 2, type: 'audio/mp4' });
	const direct = new FormData();
	direct.append('clip', file);
	expect((await postAction(endpoint, direct)).data).toMatchObject({ bytes });
	direct.append('clip', file);
	expect((await postAction(endpoint, direct)).error?.name).toBe('NotStarted');
	const repeated = actionBody({ clip: file });
	if (typeof repeated === 'string') throw new Error('Expected multipart');
	repeated.append('blob:clip', file);
	expect((await postAction(endpoint, repeated)).error?.name).toBe('NotStarted');
	expect((await post('AP8NCg==')).error?.message).toContain('multipart');
	const encoded = await epicenter('writing', 'read', '{"clip":"AP8NCg=="}');
	expect(encoded.code).toBe(2);
	expect(encoded.stderr).toContain('--file');
	const mixed = actionBody({
		text: 'hey',
		clip: file,
		files: [{ name: 'x', bytes: 'QQ==' }],
	});
	expect(
		(await postAction(`${url}actions/writing/talk`, mixed)).error?.name,
	).toBe('NotStarted');
	for (const bad of [
		new Blob(['12345']),
		{ bytes: 'QQ==', type: 'audio/wav' },
		{},
		null,
	]) {
		expect((await post(bad)).error?.name).toBe('NotStarted');
	}
	expect(
		(await postAction(endpoint, actionBody({ clip: file, n: file }))).error
			?.name,
	).toBe('NotStarted');
	expect(
		(
			await epicenter(
				'writing',
				'read',
				'{"clip":"AP8NCg=="}',
				'--file',
				'clip',
				path,
			)
		).code,
	).toBe(2);
});

test('--stdin preserves UTF-8 text, including whitespace, alongside JSON or named files', async () => {
	const text = '  "café" $HOME\r\n\n東京 ☕️\n';
	const bytes = new TextEncoder().encode(text);
	const sent = await invoke(
		tmpdir(),
		['--url', url, 'writing', 'add', '{"kind":"quote"}', '--stdin', 'body'],
		bytes,
	);
	expect(sent.code).toBe(0);
	expect(sent.stderr).toBe('"saving"\n');
	expect(JSON.parse(sent.stdout)).toMatchObject({ kind: 'quote', body: text });
	const clip = join(home, 'named');
	await writeFile(clip, 'abc');
	for (const options of [
		['--file', 'clip', clip, '--stdin', 'text'],
		['--stdin', 'text', '--file', 'clip', clip],
	]) {
		const result = await command(['writing', 'talk', ...options], bytes);
		expect(result.code).toBe(0);
		expect(JSON.parse(result.stdout)).toEqual({ text, size: 3 });
	}
});

test('--stdin refuses empty, blank and broken UTF-8 before calling even a permissive action', async () => {
	const args = ['writing', 'talk', '--stdin', 'text'];
	for (const input of [
		new Uint8Array(0),
		Uint8Array.of(32, 10),
		Uint8Array.of(65, 0xc3),
	]) {
		const result = await command(args, input);
		expect(result.code).toBe(2);
		expect(result.stdout).toBe('');
		expect(result.stderr).toContain('stdin');
	}
});

test('--stdin checks the field and reserves the only pipe', async () => {
	for (const args of [
		['writing', 'talk', '--stdin'],
		['writing', 'talk', '--stdin', 'unknown'],
		['writing', 'talk', '--stdin', 'clip'],
		['writing', 'read', '--stdin', 'n'],
		['writing', 'talk', '{"text":"first"}', '--stdin', 'text'],
		['writing', 'talk', '--stdin', 'text', '--stdin', 'text'],
		['writing', 'talk', '--file', 'clip', '-', '--stdin', 'text'],
		['writing', 'talk', '--stdin', 'text', '--file', 'clip', '-'],
	]) {
		expect((await command(args, Uint8Array.of(65))).code).toBe(2);
	}
});

test('--file stdin is binary, bounded and only consumed once', async () => {
	const args = ['writing', 'read', '--file', 'clip', '-'];
	const bytes = Uint8Array.of(0, 255, 13, 10);
	const read = await command(args, bytes);
	expect(read.code).toBe(0);
	expect(JSON.parse(read.stdout).bytes).toEqual([...bytes]);
	const larger = await command(
		['writing', 'talk', '{"text":"large"}', '--file', 'clip', '-'],
		new Uint8Array(512 * 1024),
	);
	expect(JSON.parse(larger.stdout)).toEqual({
		text: 'large',
		size: 512 * 1024,
	});
	const oversized = await command(args, new Uint8Array(5));
	expect(oversized.code).toBe(2);
	expect(oversized.stderr).toContain('4 bytes');
	expect((await command([...args, '--file', 'other', '-'], bytes)).code).toBe(
		2,
	);
	expect(
		(await command(['writing', 'talk', '--file', 'text', '-'], bytes)).code,
	).toBe(2);
});

test('MCP both lists and enforces the text-only view of the same actions', async () => {
	const rpc = async (method: string, params: object) => {
		const result = await fetch(`${url}/mcp`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		});
		return (
			(await result.json()) as {
				result: {
					tools: {
						name: string;
						inputSchema: { properties: Record<string, unknown> };
					}[];
					structuredContent: { data: unknown };
				};
			}
		).result;
	};

	const tools = await rpc('tools/list', {});
	expect(tools.tools.map((t) => t.name)).toEqual([
		'writing_add',
		'writing_talk',
	]);
	expect(
		tools.tools.find((t) => t.name === 'writing_talk')?.inputSchema.properties,
	).toEqual({ text: { type: 'string' } });
	const call = (name: string, args: object) =>
		rpc('tools/call', { name, arguments: args });
	expect(
		(await call('writing_talk', { text: 'hey' })).structuredContent.data,
	).toEqual({ text: 'hey' });
	for (const result of [
		await call('writing_read', { clip: 'QQ==' }),
		await call('writing_talk', { text: 'hey', clip: 'QQ==' }),
		await call('writing_talk', { text: 'hey', hint: 'audio/wav' }),
		await call('writing_talk', { text: 'hey', files: [] }),
		await call('writing_upload', { files: [] }),
	]) {
		expect(result.structuredContent).toMatchObject({
			error: { name: 'NotStarted' },
		});
	}
	expect(
		(
			await postAction(
				`${url}actions/writing/talk`,
				actionBody({ text: 'hey', clip: new Blob(['A']) }),
			)
		).data,
	).toEqual({ text: 'hey', size: 1 });
});

test('named files keep order, duplicate names and metadata across multipart and CLI', async () => {
	const urlUpload = `${url}actions/writing/upload`;
	const name = '同名 "draft".txt';
	const one = new File(['ab'], name, { type: 'text/plain' });
	const two = new File(['cd'], name, { type: 'text/csv' });
	const post = (files: unknown) => postAction(urlUpload, actionBody({ files }));
	expect((await post([one, two])).data).toEqual([
		[name, 'ab', one.type],
		[name, 'cd', two.type],
	]);
	const direct = new FormData();
	direct.append('files', one, 'a.txt');
	direct.append('files', two, 'a.txt');
	expect((await postAction(urlUpload, direct)).data).toMatchObject([
		['a.txt', 'ab', expect.any(String)],
		['a.txt', 'cd', expect.any(String)],
	]);
	expect((await post([{ name, bytes: 'YWI=' }])).error?.message).toContain(
		'multipart',
	);
	expect((await post([])).data).toEqual([]);
	for (const files of [
		[one, two, new File([], 'x')],
		[one, new File(['abc'], 'x')],
		one,
	]) {
		expect((await post(files)).error?.name).toBe('NotStarted');
	}
	const missing = actionBody({ files: [one, two] });
	if (typeof missing === 'string') throw Error('Expected multipart');
	missing.delete('blob:files');
	missing.append('blob:files', one);
	expect((await postAction(urlUpload, missing)).error?.name).toBe('NotStarted');
	const path = join(home, name);
	await writeFile(path, 'ab');
	const args = [
		'writing',
		'upload',
		'--file',
		'files',
		'-',
		'--file',
		'files',
		path,
	];
	const run = await command(args, Uint8Array.of(99, 100));
	expect(run.code).toBe(0);
	expect(JSON.parse(run.stdout)).toEqual([
		['stdin', 'cd', ''],
		[name, 'ab', expect.any(String)],
	]);
	expect((await command(args, Uint8Array.of(97, 98, 99))).code).toBe(2);
	expect((await command([...args, '--file', 'files', path])).code).toBe(2);
});
