import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expectErr, expectOk } from 'wellcrafted/testing';

import { fetchServe } from '../call.js';
import { runDirectory, serveSocket } from '../paths.js';
import { restartServe } from './cli.js';

const servers: Server[] = [];
const folders: string[] = [];
afterEach(async () => {
	for (const server of servers.splice(0)) server.close();
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

/**
 * A stand-in for serve that speaks just enough HTTP on TCP (`/actions/`) and
 * on the local Unix socket (`.epicenter/run/serve.sock`, `POST /restart`):
 * `answer` is given each request's first line and returns the JSON to send,
 * `'cut'` to drop the connection, or `'silent'` to hold it open and say nothing.
 */
async function fakeServe(
	answer: (requestLine: string) => object | 'cut' | 'silent' | Promise<object>,
) {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-cli-'));
	folders.push(folder);
	await mkdir(runDirectory(folder), { recursive: true });
	const handle = (socket: import('node:net').Socket) => {
		socket.on('error', () => undefined);
		async function respond(data: string | Buffer) {
			const reply = await answer(String(data).split('\r\n')[0] ?? '');
			if (reply === 'silent') return;
			if (reply === 'cut') return socket.destroy();
			const body = JSON.stringify(reply);
			socket.end(
				`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
			);
		}
		socket.once('data', (data) => {
			respond(data).catch((error) => socket.destroy(error));
		});
	};
	const httpServer = createServer(handle);
	const controlServer = createServer(handle);
	servers.push(httpServer, controlServer);
	await new Promise<void>((listening) =>
		httpServer.listen(0, '127.0.0.1', listening),
	);
	await new Promise<void>((listening) =>
		controlServer.listen(serveSocket(folder), listening),
	);
	const { port } = httpServer.address() as { port: number };
	return { folder, port };
}

test('a connection cut after the restart was asked still ends in Ok once a later serve lists', async () => {
	// Serve asked from one of its own descendants stops the caller before it can answer.
	const home = await fakeServe((line) =>
		line.startsWith('POST /restart')
			? 'cut'
			: {
					version: '9.9.9',
					startedAt: new Date(Date.now() + 1_000).toISOString(),
					actions: {},
					apps: [],
					problem: 'epicenter.ts did not load: boom',
				},
	);
	expect(expectOk(await restartServe(home, { waitMs: 5_000 }))).toBe(
		'serve restarted: epicenter 9.9.9, 0 namespaces, 0 apps\nepicenter.ts did not load: boom',
	);
});

test('a serve that takes the restart and then never lists is reported as loading or hung', async () => {
	const home = await fakeServe((line) =>
		line.startsWith('POST /restart') ? { restarting: true } : 'silent',
	);
	const error = expectErr(await restartServe(home, { waitMs: 400 }));
	expect(error.name).toBe('Unreachable');
	expect(error.message).toContain('still loading, or hung');
});

test('the wait for the new serve starts when serve answers, however long its check took', async () => {
	let restartedAt: number | undefined;
	const home = await fakeServe(async (line) => {
		if (line.startsWith('POST /restart')) {
			// A check slower than the whole wait.
			await Bun.sleep(600);
			restartedAt = Date.now() + 150;
			return { restarting: true };
		}
		if (restartedAt === undefined || Date.now() < restartedAt) return 'cut';
		return {
			version: '9.9.9',
			startedAt: new Date(restartedAt).toISOString(),
			actions: {},
			apps: [],
		};
	});
	expect(expectOk(await restartServe(home, { waitMs: 500 }))).toContain(
		'serve restarted',
	);
});

test('a listing from the serve that was asked is not taken for the new one', async () => {
	const startedAt = new Date(Date.now() - 1_000).toISOString();
	const home = await fakeServe((line) =>
		line.startsWith('POST /restart')
			? { restarting: true }
			: { version: '9.9.9', startedAt, actions: {}, apps: [] },
	);
	const error = expectErr(await restartServe(home, { waitMs: 400 }));
	expect(error.name).toBe('Unreachable');
	expect(error.message).toContain('has not restarted');
});

test('restart classifies a 403 exactly like another command', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'epicenter-cli-'));
	folders.push(folder);
	await mkdir(runDirectory(folder), { recursive: true });
	const httpServer = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: () => new Response('Forbidden', { status: 403 }),
	});
	const controlServer = Bun.serve({
		unix: serveSocket(folder),
		fetch: () => new Response('Forbidden', { status: 403 }),
	});
	try {
		const home = { folder, port: httpServer.port! };
		const usual = expectErr(
			await fetchServe(`${httpServer.url}actions/`, {}, 'cut'),
		);
		const restarted = expectErr(await restartServe(home));
		expect(restarted).toEqual(usual);
		expect(restarted.name).toBe('NotStarted');
		expect(restarted.message).toContain('serve refused the request');
	} finally {
		await httpServer.stop(true);
		await controlServer.stop(true);
	}
});
