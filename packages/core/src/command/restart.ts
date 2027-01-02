/**
 * How serve replaces itself with a fresh copy when asked (`POST
 * /serve/restart`): check that the home's program loads, stop every process
 * serve started, then `execve` the same command line. The pid, the terminal
 * or service job and the log all carry on; only the code is new.
 *
 * ```txt
 * checkProgram      run `epicenter serve check` as the exec will run serve
 * stopDescendants   SIGTERM, a wait, SIGKILL, and a second look, three times at most
 * execSelf          execve; it returns only by throwing
 * ```
 *
 * `execve` keeps children: one left running would outlive every restart, and
 * one that exits afterwards is never reaped, since the new image does not
 * know it. So serve stops and reaps them all first.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { messageOf } from 'wellcrafted/error';
import { Ok } from 'wellcrafted/result';

import { ActionError } from '../answer.js';
import type { Home } from './home.js';
import { printAnswer } from './output.js';
import { loadProgram } from './program.js';

/** How long the check may take. A program loads in seconds; an import that hangs never ends. */
const CHECK_MS = 60_000;
/** How long a descendant has to finish after SIGTERM, such as a `git commit` releasing its lock. */
const TERM_MS = 3_000;
/** How long serve waits for a killed descendant to leave the process table. */
const KILL_MS = 2_000;
/** A descendant something starts again is stopped again, this many times. */
const ROUNDS = 3;
const POLL_MS = 50;

/** A process as `ps` lists it. Its start time tells it from a later process given the same pid. */
type Listed = { pid: number; ppid: number; started: string };

/**
 * Every process on this computer, by pid, or none when `ps` cannot run.
 * A process that exited and was not yet reaped is listed too.
 */
async function listProcesses(): Promise<Map<number, Listed>> {
	const table = new Map<number, Listed>();
	try {
		const ps = Bun.spawn(['ps', '-axo', 'pid=,ppid=,lstart='], {
			stdin: 'ignore',
			stdout: 'pipe',
			stderr: 'ignore',
		});
		const text = await new Response(ps.stdout).text();
		await ps.exited;
		for (const line of text.split('\n')) {
			const [, pid, ppid, started] =
				line.match(/^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/) ?? [];
			if (pid === undefined || ppid === undefined || started === undefined)
				continue;
			// `ps` lists itself, and is gone by the time anyone reads this.
			if (Number(pid) !== ps.pid)
				table.set(Number(pid), {
					pid: Number(pid),
					ppid: Number(ppid),
					started,
				});
		}
	} catch {
		// No `ps`: serve finds no descendant and restarts anyway.
	}
	return table;
}

/**
 * Every process under `root` in `table`, found by parent pid, which reaches
 * one with its own session or process group. It cannot reach one whose
 * parent already exited: that one lists pid 1.
 */
function descendantsOf(table: Map<number, Listed>, root: number) {
	const found: Listed[] = [];
	const parents = new Set([root]);
	// A child's pid may be lower than its parent's, so look until nothing is added.
	for (let added = true; added;) {
		added = false;
		for (const listed of table.values()) {
			if (parents.has(listed.pid) || !parents.has(listed.ppid)) continue;
			parents.add(listed.pid);
			found.push(listed);
			added = true;
		}
	}
	return found;
}

function signal(processes: Listed[], name: 'SIGTERM' | 'SIGKILL') {
	for (const { pid } of processes) {
		try {
			process.kill(pid, name);
		} catch {
			// Already gone.
		}
	}
}

/** Which of `processes` are still listed, running or not yet reaped, after at most `ms`. */
async function stillListed(processes: Listed[], ms: number) {
	const deadline = Date.now() + ms;
	for (;;) {
		const table = await listProcesses();
		const left = processes.filter(
			({ pid, started }) => table.get(pid)?.started === started,
		);
		if (!left.length || Date.now() >= deadline) return left;
		await Bun.sleep(POLL_MS);
	}
}

/**
 * Stop every process this one started, and give the pids still there at the
 * end. Each round lists the descendants before any signal, since a child
 * whose parent died lists pid 1 and is lost to the walk; sends SIGTERM and
 * waits; kills what is left; and waits until each is reaped. A stuck
 * process never decides whether serve restarts, so the caller logs what is
 * returned and goes on.
 */
export async function stopDescendants(): Promise<number[]> {
	for (let round = 0; round < ROUNDS; round++) {
		const found = descendantsOf(await listProcesses(), process.pid);
		if (!found.length) return [];
		signal(found, 'SIGTERM');
		const deaf = await stillListed(found, TERM_MS);
		signal(deaf, 'SIGKILL');
		if (deaf.length) await stillListed(deaf, KILL_MS);
	}
	return descendantsOf(await listProcesses(), process.pid).map(
		({ pid }) => pid,
	);
}

/**
 * Kill every process this one started, without a wait to finish, and wait
 * until each is gone. The check ends this way, pass or fail: once it exits,
 * whatever it started lists pid 1 and nobody can find it.
 */
async function killDescendants() {
	const found = descendantsOf(await listProcesses(), process.pid);
	signal(found, 'SIGKILL');
	if (found.length) await stillListed(found, KILL_MS);
}

/**
 * What starts serve again in the home `home`, after Bun's executable: Bun's
 * own flags, the bin, and its words. The bin is the home's
 * `node_modules/.bin/epicenter` when there is one, so a restart runs the
 * library the home has installed now. `argv[1]` cannot be reused: Bun puts
 * the bin link's real path there, which names the version serve first
 * started with. A home without that link, such as one served from a
 * checkout of the library, keeps `argv[1]`.
 */
export function selfArguments(
	home: string,
	{ argv = process.argv, execArgv = process.execArgv } = {},
) {
	const [, bin = '', ...words] = argv;
	const installed = join(home, 'node_modules', '.bin', 'epicenter');
	return [...execArgv, existsSync(installed) ? installed : bin, ...words];
}

/**
 * Whether the program in the home `folder` loads: undefined when it does,
 * or the problem. It runs `epicenter serve check` in a process of its own,
 * with the executable, flags and environment `execSelf` will start serve
 * with, so the check cannot pass under a different Bun. A check that does
 * not end within `timeoutMs` is killed with everything it started.
 */
export async function checkProgram(
	folder: string,
	{
		command = [process.execPath, ...selfArguments(folder), 'check'],
		timeoutMs = CHECK_MS,
	} = {},
): Promise<string | undefined> {
	let check: Bun.Subprocess<'ignore', 'ignore', 'pipe'>;
	try {
		check = Bun.spawn(command, {
			cwd: folder,
			stdin: 'ignore',
			stdout: 'ignore',
			stderr: 'pipe',
		});
	} catch (cause) {
		return `The check could not start: ${messageOf(cause)}`;
	}
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		void listProcesses().then((table) =>
			signal(
				[
					...descendantsOf(table, check.pid),
					{ pid: check.pid, ppid: process.pid, started: '' },
				],
				'SIGKILL',
			),
		);
	}, timeoutMs);
	let said = '';
	const decoder = new TextDecoder();
	const reading = (async () => {
		for await (const chunk of check.stderr)
			said += decoder.decode(chunk, { stream: true });
	})().catch(() => undefined);
	const code = await check.exited;
	clearTimeout(timer);
	// A process the check left behind may hold its stderr open for good.
	await Promise.race([reading, Bun.sleep(500)]);
	said = said.trim();
	if (timedOut)
		return `The check did not finish in ${Math.round(timeoutMs / 1000)} s; epicenter.ts hangs while it loads`;
	if (code === 0) return undefined;
	if (code === 2) return said || 'epicenter.ts did not load';
	return `The check ended with code ${code}${said ? `:\n${said}` : ''}`;
}

/**
 * `epicenter serve check`: say whether the home's program loads, and exit 0
 * or 2. It takes no lock, binds no port and prepares no `.epicenter/`, so it
 * runs beside a serve and disturbs nothing, as long as building the program
 * starts no work (the README’s rule for modules). A program that breaks the
 * rule and starts a process has it killed here, before the check exits and
 * the process is orphaned. The exit is forced, since a module may leave a
 * timer running.
 */
export async function checkHome(home: Home): Promise<never> {
	process.chdir(home.folder);
	const { actions, apps, problem } = await loadProgram(home);
	const count = Object.keys(actions).length;
	const code = printAnswer(
		problem === undefined
			? Ok(
					`epicenter.ts loads: ${count} ${count === 1 ? 'namespace' : 'namespaces'}, ${Object.keys(apps).length} ${Object.keys(apps).length === 1 ? 'app' : 'apps'}`,
				)
			: ActionError.NotStarted({ message: problem }),
	);
	return exitAlone(code);
}

/**
 * Kill whatever this process started, let stdout and stderr drain, and exit
 * with `code`. A command that imports the program ends this way, since an
 * module may leave a timer running or a process behind.
 */
export async function exitAlone(code: number): Promise<never> {
	await killDescendants();
	// Forcing the exit must not cut what was just written.
	await Promise.all(
		[process.stdout, process.stderr].map(
			(stream) => new Promise((written) => stream.write('', written)),
		),
	);
	return process.exit(code);
}

/** Whether this Bun can replace the process image. Bun marks `process.execve` experimental. */
export const canExecSelf = () => typeof process.execve === 'function';

/**
 * Replace this process with a fresh serve for the home `home`: the same pid,
 * terminal and environment, and the command line it was started with, but
 * the library the home has installed now (`selfArguments`). `process.argv`
 * alone would drop Bun's own flags, such as the shebang's `--no-install`,
 * which are only in `execArgv`. It returns only by throwing.
 */
export function execSelf(home: string): never {
	const [executable = process.execPath] = process.argv;
	process.execve?.(
		process.execPath,
		[executable, ...selfArguments(home)],
		process.env,
	);
	throw new Error('process.execve returned');
}
