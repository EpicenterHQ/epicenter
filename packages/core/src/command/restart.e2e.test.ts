/**
 * `epicenter serve restart`, end to end: a real serve in a scratch home on
 * a free port, started through the bin as a program so the shebang's flags
 * apply, and asked to replace itself. Each test starts its own serve.
 */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
	mkdir,
	mkdtemp,
	realpath,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Listing, Restart } from '../call.js';
import { serveSocket } from '../paths.js';
import { checkProgram } from './restart.js';

setDefaultTimeout(60_000);

const bin = resolve(import.meta.dir, 'bin.ts');
const library = resolve(import.meta.dir, '..', '..');

/**
 * One app whose actions show what the serve process is and start what a
 * restart must stop. While a file named `hang` sits beside it, the import
 * never ends.
 */
const EPICENTER_TS = `import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineAction, defineEpicenter, Ok, type Update } from '@epicenter/core';

if (existsSync(join(import.meta.dir, 'hang')))
	await new Promise(() => setInterval(() => {}, 1000));

const about = defineAction({
	description: 'What this serve process is',
	input: {},
	run: () =>
		Ok({
			pid: process.pid,
			cwd: process.cwd(),
			flags: process.execArgv,
			secret: process.env.EPICENTER_TEST_SECRET ?? null,
		}),
});
const spawn = defineAction({
	description: 'Start one child that ends on SIGTERM and one that ignores it',
	input: {},
	run: () =>
		Ok({
			polite: Bun.spawn(['sleep', '300']).pid,
			deaf: Bun.spawn(['sh', '-c', 'trap "" TERM; exec sleep 300']).pid,
		}),
});
const wait = defineAction({
	description: 'Send one update, then never answer',
	input: {},
	async run(_input, update: Update<string>) {
		update('waiting');
		await new Promise(() => {});
		return Ok(null);
	},
});

export default defineEpicenter({
	actions: { probe: { description: 'Shows the serve process', actions: { about, spawn, wait } } },
});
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
	return port as number;
}

async function waitFor<T>(
	what: string,
	read: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
		const value = await read();
		if (value !== undefined) return value;
		await Bun.sleep(25);
	}
	throw new Error(`Timed out waiting for ${what}`);
}

/** Whether a process with this pid exists, running or not yet reaped. */
function exists(pid: number) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Every process whose parent is `pid`, as `ps` prints it. */
async function childrenOf(pid: number) {
	const ps = Bun.spawn(['ps', '-axo', 'pid=,ppid=,stat=,command='], {
		stdout: 'pipe',
	});
	const text = await new Response(ps.stdout).text();
	return text
		.split('\n')
		.filter((line) => Number(line.trim().split(/\s+/)[1]) === pid)
		.filter((line) => Number(line.trim().split(/\s+/)[0]) !== ps.pid);
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A scratch home, with what `bun install` gives one, and nothing running in it. */
async function makeHome(program = EPICENTER_TS) {
	const home = await realpath(
		await mkdtemp(join(tmpdir(), 'epicenter-restart-')),
	);
	cleanups.push(() => rm(home, { recursive: true, force: true }));
	const port = await freePort();
	const listener = [bin, '--port', String(port)];
	await writeFile(join(home, 'epicenter.ts'), program);
	await mkdir(join(home, 'node_modules', '@epicenter'), { recursive: true });
	await symlink(library, join(home, 'node_modules', '@epicenter', 'core'));
	const url = `http://127.0.0.1:${port}`;

	/** Run the command in the home, as a person would. */
	async function epicenter(...args: string[]) {
		const run = Bun.spawn(
			[...(args[0] === '--port' ? [bin] : listener), ...args],
			{
				cwd: home,
				stdout: 'pipe',
				stderr: 'pipe',
			},
		);
		const [stdout, stderr, code] = await Promise.all([
			new Response(run.stdout).text(),
			new Response(run.stderr).text(),
			run.exited,
		]);
		return { stdout, stderr, code };
	}

	/** The listing, or undefined while serve is not answering one. */
	async function listing() {
		try {
			const response = await fetch(`${url}/actions/`, {
				signal: AbortSignal.timeout(500),
			});
			if (response.ok) return (await response.json()) as Listing;
		} catch {}
		return undefined;
	}

	/** Call one of the probe app's actions and give its data. */
	async function probe<T>(action: string) {
		const { stdout, stderr, code } = await epicenter('probe', action);
		expect(code, stderr).toBe(0);
		return JSON.parse(stdout) as T;
	}

	/** Start serve and give it once it is listening, whether or not its program has loaded. */
	async function start({ command = [...listener, 'serve'], cwd = home } = {}) {
		const serve = Bun.spawn(command, { cwd, stdout: 'ignore', stderr: 'pipe' });
		const said = { text: '' };
		// Serve's stderr outlives each restart, so it is drained until serve ends.
		void (async () => {
			const decoder = new TextDecoder();
			for await (const chunk of serve.stderr)
				said.text += decoder.decode(chunk, { stream: true });
		})().catch(() => undefined);
		cleanups.push(async () => {
			serve.kill('SIGKILL');
			await serve.exited;
		});
		await waitFor('serve to listen', async () => {
			if (serve.exitCode !== null)
				throw new Error(`serve stopped before listening:\n${said.text}`);
			return (await fetch('http://localhost/restart', {
				unix: serveSocket(home),
			}).catch(() => undefined))
				? true
				: undefined;
		});
		return { serve, said };
	}

	const restart = () =>
		fetch('http://localhost/restart', {
			unix: serveSocket(home),
			method: 'POST',
		}).then((response) => response.json() as Promise<Restart>);

	return { home, url, epicenter, listing, probe, start, restart };
}

type About = {
	pid: number;
	cwd: string;
	flags: string[];
	secret: string | null;
};

test('a restart keeps the pid and loads the changed program; a broken program is refused and serve runs on', async () => {
	const { home, epicenter, listing, probe, start } = await makeHome();
	const { serve, said } = await start();
	const first = await waitFor('the listing', listing);
	expect((await probe<About>('about')).pid).toBe(serve.pid);

	// A program that does not load: serve says so and changes nothing.
	await writeFile(join(home, 'epicenter.ts'), 'throw new Error("boom");\n');
	const refused = await epicenter('serve', 'restart');
	expect(refused.code).toBe(2);
	expect(refused.stderr).toBe(
		'serve did not restart and is still running.\nepicenter.ts did not load: boom\n',
	);
	expect(await listing()).toEqual(first);
	expect((await probe<About>('about')).pid).toBe(serve.pid);

	// One that loads: the same process, started later, running the new code.
	await writeFile(
		join(home, 'epicenter.ts'),
		EPICENTER_TS.replace('Shows the serve process', 'Changed'),
	);
	const restarted = await epicenter('serve', 'restart');
	expect(restarted.stderr).toBe('');
	expect(restarted.code).toBe(0);
	expect(restarted.stdout).toMatch(/^serve restarted: epicenter \S+, 1 app\n$/);
	const second = await listing();
	expect(second?.apps[0]?.description).toBe('Changed');
	expect(Date.parse(second?.startedAt ?? '')).toBeGreaterThan(
		Date.parse(first.startedAt),
	);
	expect((await probe<About>('about')).pid).toBe(serve.pid);
	expect(said.text).toContain('Restarting, asked by epicenter/');
	expect((await epicenter()).stdout).toMatch(/started \d+s ago/);

	// The new image took the home's lock again.
	const another = await epicenter('serve');
	expect(another.code).toBe(2);
	expect(another.stderr).toContain(
		'Epicenter is already running for this home',
	);
});

test('a slow restart check still reports why the new program was refused', async () => {
	const { home, listing, start, restart } = await makeHome();
	await start();
	const before = await waitFor('the listing', listing);
	await writeFile(
		join(home, 'epicenter.ts'),
		// Wait past Bun's default 10-second idle timeout.
		'await Bun.sleep(15_000); throw new Error("slow configuration error");\n',
	);

	expect(await restart()).toEqual({
		restarting: false,
		problem:
			'serve did not restart and is still running.\nepicenter.ts did not load: slow configuration error',
	});
	expect(await listing()).toEqual(before);
});

test('serve starts from a subfolder, moves to the home, and reads no .env, before or after a restart', async () => {
	const { home, epicenter, probe, start } = await makeHome();
	await mkdir(join(home, 'apps'));
	await writeFile(join(home, '.env'), 'EPICENTER_TEST_SECRET=home\n');
	await writeFile(join(home, 'apps', '.env'), 'EPICENTER_TEST_SECRET=sub\n');
	await start({ cwd: join(home, 'apps') });
	const expected = {
		cwd: home,
		flags: ['--no-install', '--no-env-file'],
		secret: null,
	};
	expect(await probe<About>('about')).toMatchObject(expected);
	expect((await epicenter('serve', 'restart')).code).toBe(0);
	expect(await probe<About>('about')).toMatchObject(expected);
});

test('a restart stops and reaps everything serve started, killing a child that ignores SIGTERM', async () => {
	const { epicenter, probe, start } = await makeHome();
	const { serve } = await start();
	const { polite, deaf } = await probe<{ polite: number; deaf: number }>(
		'spawn',
	);
	cleanups.push(async () => {
		for (const pid of [polite, deaf]) if (exists(pid)) process.kill(pid, 9);
	});
	expect(exists(polite) && exists(deaf)).toBe(true);
	const restarted = await epicenter('serve', 'restart');
	expect(restarted.code, restarted.stderr).toBe(0);
	// Neither runs on, and neither is left for the new image as <defunct>.
	expect(exists(polite)).toBe(false);
	expect(exists(deaf)).toBe(false);
	expect(await childrenOf(serve.pid)).toEqual([]);
});

test('a call left open ends for its caller, and the restart completes', async () => {
	const { url, epicenter, start, listing } = await makeHome();
	await start();
	await waitFor('the listing', listing);
	const call = await fetch(`${url}/actions/probe/wait`, {
		method: 'POST',
		body: '{}',
	});
	const reader = call.body?.getReader();
	const first = await reader?.read();
	expect(new TextDecoder().decode(first?.value)).toBe('{"update":"waiting"}\n');
	const restarted = await epicenter('serve', 'restart');
	expect(restarted.code, restarted.stderr).toBe(0);
	// The stream ends, cleanly or not, with no answer line.
	const rest = await reader?.read().catch(() => ({ done: true }));
	expect(rest?.done).toBe(true);
});

test('the route answers while the program is still loading', async () => {
	const { home, epicenter, listing, start } = await makeHome();
	await writeFile(join(home, 'hang'), '');
	await start();
	expect(await listing()).toBeUndefined();
	// The check hangs as serve does until the cause is gone.
	await rm(join(home, 'hang'));
	const restarted = await epicenter('serve', 'restart');
	expect(restarted.code, restarted.stderr).toBe(0);
	expect(restarted.stdout).toContain('1 app');
});

test('a serve whose program failed to load restarts into the fixed one', async () => {
	const { home, url, epicenter, listing, start } = await makeHome(
		'throw new Error("boom");\n',
	);
	await start();
	expect((await waitFor('the listing', listing)).problem).toContain('boom');
	for (const path of ['/files', '/files/epicenter.ts', '/files/']) {
		expect((await fetch(url + path)).status).toBe(404);
	}
	await writeFile(join(home, 'epicenter.ts'), EPICENTER_TS);
	const restarted = await epicenter('serve', 'restart');
	expect(restarted.code, restarted.stderr).toBe(0);
	expect((await listing())?.apps.map((app) => app.name)).toEqual(['probe']);
});

test('a second request during a restart is told one is under way', async () => {
	const { listing, start, restart } = await makeHome();
	await start();
	const { startedAt } = await waitFor('the listing', listing);
	const answers = await Promise.all([restart(), restart()]);
	expect(answers).toContainEqual({ restarting: true });
	expect(answers).toContainEqual({
		restarting: false,
		problem:
			'A restart is already under way; run epicenter in a moment to see it.',
	});
	await waitFor('the new serve', async () =>
		((await listing())?.startedAt ?? startedAt) > startedAt ? true : undefined,
	);
});

test('a Bun without process.execve says so and serve keeps running', async () => {
	const { home, url, listing, start, restart } = await makeHome();
	const preload = join(home, 'no-execve.ts');
	await writeFile(
		preload,
		'delete (process as { execve?: unknown }).execve;\n',
	);
	await start({
		command: [
			'bun',
			'--preload',
			preload,
			bin,
			'--port',
			new URL(url).port,
			'serve',
		],
	});
	const before = await waitFor('the listing', listing);
	const answer = await restart();
	expect(answer).toEqual({
		restarting: false,
		problem: expect.stringContaining('process.execve'),
	});
	await Bun.sleep(300);
	expect(await listing()).toEqual(before);
});

test('serve check runs beside a serve and disturbs nothing, and alone it prepares nothing', async () => {
	const { home, epicenter, listing, start } = await makeHome();
	// Alone: no lock to take and no .epicenter/ made.
	const alone = await epicenter('serve', 'check');
	expect(alone).toEqual({
		stdout: 'epicenter.ts loads: 1 app\n',
		stderr: '',
		code: 0,
	});
	expect(existsSync(join(home, '.epicenter'))).toBe(false);
	// Beside a serve that holds the lock and the port.
	await start();
	const before = await waitFor('the listing', listing);
	expect((await epicenter('serve', 'check')).code).toBe(0);
	await writeFile(join(home, 'epicenter.ts'), 'export default {};\n');
	const broken = await epicenter('serve', 'check');
	expect(broken.code).toBe(2);
	expect(broken.stderr).toContain('must default-export defineEpicenter');
	expect(await listing()).toEqual(before);
});

test('a process the program starts while it loads does not outlive the check', async () => {
	const { home, epicenter } = await makeHome();
	const pidFile = join(home, 'child.pid');
	await writeFile(
		join(home, 'epicenter.ts'),
		`await Bun.write(${JSON.stringify(pidFile)}, String(Bun.spawn(['sleep', '300']).pid));\n${EPICENTER_TS}`,
	);
	const checked = await epicenter('serve', 'check');
	const child = Number(await Bun.file(pidFile).text());
	cleanups.push(async () => {
		if (exists(child)) process.kill(child, 9);
	});
	expect(checked.code, checked.stderr).toBe(0);
	expect(exists(child)).toBe(false);
});

test('a check that hangs is killed with the processes it started', async () => {
	const { home } = await makeHome();
	const pidFile = join(home, 'child.pid');
	const script = join(home, 'hangs.ts');
	await writeFile(
		script,
		`await Bun.write(${JSON.stringify(pidFile)}, String(Bun.spawn(['sleep', '300']).pid));
		await new Promise(() => setInterval(() => {}, 1000));\n`,
	);
	const problem = await checkProgram(home, {
		command: ['bun', script],
		timeoutMs: 1_000,
	});
	expect(problem).toContain('did not finish in 1 s');
	const child = Number(await Bun.file(pidFile).text());
	cleanups.push(async () => {
		if (exists(child)) process.kill(child, 9);
	});
	await waitFor('the child to end', () => (exists(child) ? undefined : true));
});

test('schedules and an explicit port survive validation and restart on a plain project', async () => {
	const { home, epicenter, listing, start } = await makeHome(`
		import { defineAction, defineEpicenter, Ok } from '@epicenter/core';
		const status = defineAction({ description: 'Status', input: {}, run: () => Ok({ ready: true }) });
		export default defineEpicenter({ actions: { probe: { description: 'Probe', actions: { status } } },
			schedules: { check: { cron: '0 8 * * *', action: 'probe.status', input: {} } }
		});
	`);
	await writeFile(join(home, 'package.json'), '{"private":true}');
	expect((await epicenter('serve', 'check')).code).toBe(0);
	expect(existsSync(join(home, '.epicenter'))).toBe(false);
	await start();
	expect((await waitFor('the listing', listing)).schedules?.[0]?.name).toBe(
		'check',
	);
	const restart = await epicenter('serve', 'restart');
	expect(restart.code, restart.stderr).toBe(0);
	const status = await epicenter('probe', 'status');
	expect(status.code, status.stderr).toBe(0);
	expect(JSON.parse(status.stdout)).toEqual({ ready: true });
	expect((await listing())?.schedules?.[0]?.name).toBe('check');
});

test('a former entry function is refused without invoking it', async () => {
	const { home, epicenter } = await makeHome(`
		export default function home() {
			throw Error("must not run");
		}
	`);
	const check = await epicenter('serve', 'check');
	expect(check.code).toBe(2);
	expect(check.stderr).toContain('must default-export defineEpicenter');
	expect(existsSync(join(home, '.epicenter'))).toBe(false);
});

test('old settings cannot disable declared jobs', async () => {
	const { home, start, listing, epicenter } = await makeHome(`
		import { defineAction, defineEpicenter, Ok } from '@epicenter/core';
		const status = defineAction({ description: 'Status', input: {}, run: () => Ok({}) });
		export default defineEpicenter({ actions: { probe: { description: 'Probe', actions: { status } } },
			schedules: { check: { cron: '0 8 * * *', action: 'probe.status', input: {} } }
		});
	`);
	const file = join(home, '.epicenter/installation.json');
	await Bun.write(file, '{"runSharedJobs":false}');
	await start();
	const local = await waitFor('the listing', listing);
	expect(local.problem).toBeUndefined();
	expect(local.schedules?.[0]?.name).toBe('check');
	await Bun.write(file, '{');
	expect((await epicenter('serve', 'check')).code).toBe(0);
});

test('plain projects run declared schedules and reject invalid calls', async () => {
	const { home, epicenter, listing, start } = await makeHome(`
		import { defineAction, defineEpicenter, Ok } from '@epicenter/core';
		const status = defineAction({ description: 'Status', input: {}, run: () => Ok({}) });
		export default defineEpicenter({ actions: { probe: { description: 'Probe', actions: { status } } },
			schedules: { check: { cron: '0 8 * * *', action: 'probe.status', input: {} } }
		});
	`);
	await writeFile(join(home, 'package.json'), '{}');
	await start();
	const local = await waitFor('the listing', listing);
	expect(local.problem).toBeUndefined();
	expect(local.schedules?.[0]?.name).toBe('check');
	const entry = join(home, 'epicenter.ts');
	await writeFile(
		entry,
		(await Bun.file(entry).text()).replace("'probe.status'", "'probe.missing'"),
	);
	const result = await epicenter('serve', 'check');
	expect(result.code).toBe(2);
	expect(result.stderr).toContain('schedules.check');
	for (const args of [
		['serve', '--host'],
		['build', '--host'],
		['serve', 'check', '--host'],
		['serve', '--host', '--host'],
		['--port', '0', 'serve', 'check'],
		['--port', '65536', 'serve', 'check'],
		['--port', '1.5', 'serve', 'check'],
	]) {
		expect((await epicenter(...args)).code).toBe(2);
	}
});

test('the one-file reading list works from a plain project with no package marker', async () => {
	const source = await Bun.file(
		join(library, 'starter', 'epicenter.ts'),
	).text();
	const { home, epicenter, start } = await makeHome(source);
	await writeFile(
		join(home, 'package.json'),
		'{"type":"module","private":true}',
	);
	await start();
	const add = await epicenter('books', 'add', '{"title":"Middlemarch"}');
	expect(add.code, add.stderr).toBe(0);
	const list = await epicenter('books', 'list');
	expect(list.code, list.stderr).toBe(0);
	expect(JSON.parse(list.stdout)).toMatchObject([
		{ body: 'Middlemarch', fields: { finished: false } },
	]);
});
