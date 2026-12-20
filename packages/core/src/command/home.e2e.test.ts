/**
 * One home, end to end: a `package.json` marker, an `epicenter.ts` that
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
import { type Listing, postAction } from '../call.js';

setDefaultTimeout(30_000);

const bin = resolve(import.meta.dir, 'bin.ts');
const library = resolve(import.meta.dir, '..', '..');

const EPICENTER_TS = `import { defineData, defineEpicenter, field } from '@epicenter/core';
import { writing } from './apps/writing';

export const data = defineData(import.meta.dir, {
	notes: {
		description: 'writing note',
		fields: { kind: field.select(['thought', 'quote', 'link']) },
	},
});
export type Data = typeof data;

export default defineEpicenter({ apps: { writing: writing(data) } });
`;

const WRITING_TS = `import { defineAction, field, timeId, type Update, Ok } from '@epicenter/core';
import type { Data } from '../../epicenter';

export function writing({ notes }: Data) {
	const add = defineAction({
		description: 'Save a thought, quote or link, named by the time',
		input: {
			body: field.text({ pattern: '\\\\S' }),
			kind: field.select(['thought', 'quote', 'link'], { optional: true }),
		},
		run: async ({ body, kind = 'thought' }, update: Update<string>) => {
			update('saving');
			return notes.create(timeId(), { body, kind });
		},
	});
	const read = defineAction({
		description: 'Count bytes',
		input: { clip: field.blob({maxBytes: 4}), n: field.integer({optional: true}) },
		run: async ({clip, n}) => Ok({bytes:[...await clip.bytes()],type:clip.type,n}),
	});
	const talk = defineAction({
		description: 'Answer a line',
		input: { text: field.text(), clip: field.blob({ optional: true }), files: field.files({maxItems:2, maxBytes:4, optional:true}), hint: Object.assign(field.text({ optional: true }), { 'x-epicenter-mcp':false }) },
		run: ({ text, clip }) => Ok({text, size:clip?.size}),
	});
	const upload = defineAction({
		description: 'Read each named file',
		input: { files: field.files({maxItems:2, maxBytes:4}) },
		async run({files}) {return Ok(await Promise.all(files.map(async f=>[f.name,await f.text(),f.type])));},
	});
	return { description: 'Notes for later writing', actions: { add, read, talk, upload } };
}
`;

/** A port nothing listens on now. */
function freePort() {
	const probe = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: () => new Response(),
	});
	const { port } = probe;
	probe.stop(true);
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
	const run = Bun.spawn(['bun', bin, ...args], {
		cwd: home,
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
	const port = freePort();
	url = `http://127.0.0.1:${port}/`;
	await writeFile(
		join(home, 'package.json'),
		JSON.stringify({ private: true, epicenter: { port } }),
	);
	await writeFile(join(home, 'epicenter.ts'), EPICENTER_TS);
	await mkdir(join(home, 'apps', 'writing'), { recursive: true });
	await writeFile(join(home, 'apps', 'writing', 'index.ts'), WRITING_TS);
	// What `bun install` gives a home, without the network.
	await mkdir(join(home, 'node_modules', '@epicenter'), { recursive: true });
	await symlink(library, join(home, 'node_modules', '@epicenter', 'core'));
	const server = Bun.spawn(['bun', bin, 'serve'], {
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

test('epicenter lists the apps serve loaded', async () => {
	const { stdout, code } = await epicenter();
	expect(code).toBe(0);
	expect(stdout).toContain('writing  Notes for later writing');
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

test('the public listing describes uploads once and old commands still recognize a single file', async () => {
	const listing = async (cli: boolean) => {
		const response = await fetch(`${url}actions/`, {
			headers: cli ? { 'x-epicenter-home': encodeURIComponent(home) } : {},
		});
		const { apps } = (await response.json()) as Listing;
		const field = (name: string, key: string) =>
			apps[0]?.actions.find((action) => action.name === name)?.input.properties[
				key
			];
		return { clip: field('read', 'clip'), files: field('upload', 'files') };
	};
	const bytes = { type: 'string', contentEncoding: 'base64', maxLength: 8 };
	const type = { type: 'string' };
	const marker = { 'x-epicenter-upload': { maxBytes: 4 } };
	expect(await listing(false)).toEqual({
		clip: {
			type: 'object',
			required: ['bytes'],
			properties: { bytes, type },
			additionalProperties: false,
			...marker,
		},
		files: {
			type: 'array',
			maxItems: 2,
			items: {
				type: 'object',
				required: ['name', 'bytes'],
				properties: { name: { type: 'string' }, bytes, type },
				additionalProperties: false,
			},
			...marker,
		},
	});
	expect((await listing(true)).clip).toMatchObject({
		type: 'string',
		'x-epicenter-blob': true,
		'x-maxBytes': 4,
	});
});

test('one blob field accepts CLI files, multipart HTTP and legacy JSON', async () => {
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
	expect((await post('AP8NCg==')).data).toMatchObject({ bytes, n: 2 });
	expect((await post({ bytes: 'AP8NCg==', type: 'audio/mp4' })).data).toEqual({
		bytes,
		n: 2,
		type: 'audio/mp4',
	});
	for (const bad of [
		'!!!!',
		'AP8NCgA=',
		{ bytes: 'AP8NCgA=' },
		{ bytes: 'YQ==', type: 42 },
		{ bytes: 'YQ==', name: 'should-be-anonymous' },
		'AAAAAAAAAAAA',
		new Blob(['12345']),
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

test('stdin is binary, bounded and only consumed once', async () => {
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
		const result = await fetch(url, {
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
				JSON.stringify({ text: 'hey', clip: 'QQ==', hint: 'audio/wav' }),
			)
		).data,
	).toEqual({ text: 'hey', size: 1 });
});

test('named files keep order, duplicate names and metadata across multipart, CLI and legacy JSON', async () => {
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
	expect((await post([{ name, bytes: 'YWI=' }])).data).toEqual([
		[name, 'ab', ''],
	]);
	expect((await post([])).data).toEqual([]);
	expect(
		(await post([{ name, bytes: 'YWI=', type: 'text/plain' }])).data,
	).toEqual([[name, 'ab', one.type]]);
	for (const files of [
		[{ name, bytes: 'YQ==', type: false }],
		[{ name, bytes: '!!!!' }],
		[{ name, bytes: 'YQ' }],
		[{ name, bytes: 'YQ=!' }],
		[{ name, bytes: 'YQ==YQ==' }],
		[
			{ name, bytes: 'YWJjZA==' },
			{ name, bytes: 'YQ==' },
		],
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
