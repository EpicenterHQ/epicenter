/**
 * `epicenter serve`: process lifecycle for one running home.
 *
 * ```txt
 * GET  /actions/                namespaces, actions, input schemas and UI paths
 * POST /actions/<namespace>/<action>  run one action; the body is JSON or multipart
 * GET  <mount>/<file>           a mounted UI build
 * *    <custom>                 optional `fetch` escape hatch in epicenter.ts
 * ```
 *
 * Local control (`epicenter serve restart`) listens on `.epicenter/run/serve.sock`
 * (mode 0600), never over HTTP.
 *
 * Serve imports the home's `epicenter.ts` once, when it starts, and answers
 * every request from that one program until it stops or is asked to restart
 * (`program.ts`, `restart.ts`). HTTP routing, security guards, compression and
 * CSP sandboxing live in `http.ts`.
 */

import { chmodSync, mkdirSync, rmSync } from 'node:fs';

import { defineErrors, messageOf } from 'wellcrafted/error';
import { createLogger } from 'wellcrafted/logger';
import { Err, trySync } from 'wellcrafted/result';

import type { Answer } from '../answer.js';
import { ActionError } from '../answer.js';
import type { Restart } from '../call.js';
import { prepareEpicenter } from '../disk.js';
import { runDirectory, serveSocket } from '../paths.js';
import { lockHome } from './home-lock.js';
import type { Home } from './home.js';
import { createHandler, sandboxed } from './http.js';
import { stderrJsonLines, writeErr } from './output.js';
import { loadProgram, type Program } from './program.js';
import {
	canExecSelf,
	checkProgram,
	execSelf,
	stopDescendants,
} from './restart.js';
import { startSchedules } from './schedules.js';

export { createHandler } from './http.js';

/** Serve listens only here. */
const LOOPBACK = '127.0.0.1';

/** Bun's limit covers every route, so it only stops what no disk would hold. */
const MAX_BODY_BYTES = 2 ** 50;

/** Long enough for the answer to a restart to leave before serve stops listening. */
const FLUSH_MS = 100;

/** What serve could not do in the background. Nobody awaits it, so it is logged. */
const ServeError = defineErrors({
	Unhandled: ({ cause }: { cause: unknown }) => ({
		message: `A promise nothing awaited rejected: ${messageOf(cause)}`,
	}),
	Uncaught: ({ cause }: { cause: unknown }) => ({
		message: `An error nothing caught was thrown: ${messageOf(cause)}`,
	}),
	LeftRunning: ({ pids }: { pids: number[] }) => ({
		message: `A restart left processes serve started still running: ${pids.join(', ')}`,
	}),
	NotReplaced: ({ cause }: { cause: unknown }) => ({
		message: `serve stopped to restart and could not start again: ${messageOf(cause)}`,
	}),
});

const serveLog = createLogger('epicenter/serve', stderrJsonLines);

/** Who asked for a restart, as far as the request says. */
function callerOf({ headers }: Request) {
	const named = (['tailscale-user-login', 'origin', 'user-agent'] as const)
		.map((name) => headers.get(name))
		.filter((value) => value);
	return named.length ? named.join(', ') : 'a caller that named nothing';
}

/**
 * Serve the home until the process receives SIGINT or SIGTERM, then exit
 * with 0; the answer is only ever why serve did not start, a `NotStarted`.
 * It moves to the home's folder first, so a relative path means the same
 * wherever serve was started, and refuses when it cannot listen, such as
 * when the port is taken.
 *
 * `POST /serve/restart` replaces the process with a fresh copy of itself
 * (`restart.ts`), and only after `epicenter serve check` says the program
 * loads: a program that does not load is the one mistake that takes every
 * app down at once. It asks nothing of running work, which a power cut
 * would stop the same way.
 */
export async function serveHome(home: Home): Promise<Answer> {
	const { error: unmoved } = trySync({
		try: () => process.chdir(home.folder),
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve could not move to ${home.folder}: ${messageOf(cause)}`,
			}),
	});
	if (unmoved !== null) return Err(unmoved);
	// Before any app runs, so its private files land in a private folder.
	const { data: run, error: unprepared } = trySync({
		try: () => {
			prepareEpicenter(home.folder);
			const directory = runDirectory(home.folder);
			mkdirSync(directory, { recursive: true });
			return directory;
		},
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve could not prepare .epicenter/: ${messageOf(cause)}`,
			}),
	});
	if (unprepared !== null) return Err(unprepared);
	const { data: lock, error: locked } = lockHome(run);
	if (locked !== null) return Err(locked);
	const loading = Promise.withResolvers<Program>();
	let schedules: ReturnType<typeof startSchedules>;
	// Fail on an unavailable address before any app loads.
	const { data: server, error: unheard } = trySync({
		try: () =>
			Bun.serve({
				hostname: LOOPBACK,
				port: home.port,
				idleTimeout: 0,
				maxRequestBodySize: MAX_BODY_BYTES,
				// Bun's development mode answers a throw with its stack.
				development: false,
				// An address still belongs to one listener, even across different homes.
				reusePort: false,
				fetch: createHandler(home, loading.promise, {
					listSchedules: () => schedules?.list(),
				}),
				error: (error) => {
					serveLog.error(error);
					return sandboxed(
						new Response('serve could not answer', { status: 500 }),
					);
				},
			}),
		catch: (cause) =>
			ActionError.NotStarted({
				message:
					(cause as NodeJS.ErrnoException | undefined)?.code === 'EADDRINUSE'
						? `Port ${home.port} is in use. If that is not this home's serve, use --port <number> before the command.`
						: `serve could not listen on ${LOOPBACK}:${home.port}: ${messageOf(cause)}`,
			}),
	});
	if (unheard !== null) {
		lock.close();
		return Err(unheard);
	}
	const socketPath = serveSocket(home.folder);
	const { data: control, error: uncontroled } = trySync({
		try: () => {
			rmSync(socketPath, { force: true });
			const listener = Bun.serve({
				unix: socketPath,
				development: false,
				fetch: async (request, server) => {
					const { pathname } = new URL(request.url);
					if (pathname !== '/restart')
						return new Response('Not found', { status: 404 });
					if (request.method !== 'POST')
						return new Response('Method not allowed', {
							status: 405,
							headers: { allow: 'POST' },
						});
					// The restart check enforces its own deadline. Keep its reply connected.
					server.timeout(request, 0);
					return Response.json(await restart(request), {
						headers: { 'cache-control': 'no-store' },
					});
				},
			});
			chmodSync(socketPath, 0o600);
			return listener;
		},
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve could not open control socket ${socketPath}: ${messageOf(cause)}`,
			}),
	});
	if (uncontroled !== null) {
		await server.stop(true);
		lock.close();
		return Err(uncontroled);
	}
	let restarting = false;
	let replacing = false;
	/** Stop what serve started, then become a fresh serve. Nothing here waits for running work. */
	const replace = async () => {
		replacing = true;
		schedules?.stop();
		// Stops listening; a call under way keeps its connection until the close below.
		void server.stop();
		void control.stop();
		const left = await stopDescendants();
		if (left.length) serveLog.warn(ServeError.LeftRunning({ pids: left }));
		await server.stop(true);
		await control.stop(true);
		rmSync(socketPath, { force: true });
		lock.close();
		try {
			execSelf(home.folder);
		} catch (cause) {
			serveLog.error(ServeError.NotReplaced({ cause }));
			process.exit(1);
		}
	};
	const restart = async (request: Request): Promise<Restart> => {
		if (!canExecSelf())
			return {
				restarting: false,
				problem:
					'This Bun has no process.execve, so serve cannot restart itself. Stop serve and start it again.',
			};
		if (restarting)
			return {
				restarting: false,
				problem:
					'A restart is already under way; run epicenter in a moment to see it.',
			};
		restarting = true;
		// Whatever the check does, a refusal leaves the route open to the next request.
		const problem = await checkProgram(home.folder).catch(
			(cause: unknown) => `The check could not run: ${messageOf(cause)}`,
		);
		if (problem !== undefined) {
			restarting = false;
			writeErr(
				`Not restarting, asked by ${callerOf(request)}: the check failed.\n${problem}`,
			);
			return {
				restarting: false,
				problem: `serve did not restart and is still running.\n${problem}`,
			};
		}
		writeErr(`Restarting, asked by ${callerOf(request)}`);
		setTimeout(() => void replace(), FLUSH_MS);
		return { restarting: true };
	};
	// One app's stray timer or late rejection must not stop every app.
	process.on('unhandledRejection', (cause) =>
		serveLog.error(ServeError.Unhandled({ cause })),
	);
	process.on('uncaughtException', (cause) =>
		serveLog.error(ServeError.Uncaught({ cause })),
	);
	const stopping = Promise.withResolvers<void>();
	const stop = () => {
		schedules?.stop();
		stopping.resolve();
	};
	process.once('SIGINT', stop);
	process.once('SIGTERM', stop);
	try {
		const program = await Promise.race([loadProgram(home), stopping.promise]);
		if (program) {
			// A program that finishes loading while serve stops to restart runs no schedule.
			if (!replacing) schedules = startSchedules(program);
			loading.resolve(program);
			const base = `http://${LOOPBACK}:${home.port}`;
			writeErr(`Listening on ${base}. The listing: ${base}/actions/`);
			if (program.problem) writeErr(program.problem);
			await stopping.promise;
		}
		// Keep the lock while any app code can still run. Exit cuts pending calls.
		await server.stop(true);
		await control.stop(true);
		return process.exit(0);
	} catch (cause) {
		serveLog.error(ServeError.Uncaught({ cause }));
		return process.exit(1);
	} finally {
		rmSync(socketPath, { force: true });
		lock.close();
	}
}
