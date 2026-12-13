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
import { postAction } from '../call.js';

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
	return { description: 'Notes for later writing', actions: { add, read } };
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
async function epicenter(...args: string[]) {
	const run = Bun.spawn(['bun', bin, ...args], {
		cwd: home,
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
		'add   Save a thought, quote or link, named by the time (body, kind?)',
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

test('one blob field accepts CLI files, multipart HTTP and MCP base64', async () => {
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
	const repeated = actionBody({ clip: file });
	if (typeof repeated === 'string') throw new Error('Expected multipart');
	repeated.append('blob:clip', file);
	expect((await postAction(endpoint, repeated)).error?.name).toBe('NotStarted');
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
						inputSchema: { properties: { clip: unknown } };
					}[];
					structuredContent: { data: unknown };
				};
			}
		).result;
	};
	const tools = await rpc('tools/list', {});
	expect(
		tools.tools.find((tool) => tool.name === 'writing_read')?.inputSchema
			.properties.clip,
	).toMatchObject({ type: 'string', contentEncoding: 'base64', maxLength: 8 });
	const call = await rpc('tools/call', {
		name: 'writing_read',
		arguments: { clip: 'AP8NCg==', n: 2 },
	});
	expect(call.structuredContent.data).toMatchObject({ bytes, n: 2 });
	for (const bad of [
		'!!!!',
		'AP8NCgA=',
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
