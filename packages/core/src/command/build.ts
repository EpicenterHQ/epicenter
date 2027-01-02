/** Build mounted pages with relative asset URLs. Replace a live build only after Vite succeeds. */
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';

import { defineErrors, messageOf } from 'wellcrafted/error';
import { Err, Ok, type Result } from 'wellcrafted/result';

import { ActionError, type Answer } from '../answer.js';
import { prepareEpicenter } from '../disk.js';
import { builtUi } from '../paths.js';
import type { Home } from './home.js';
import { printAnswer, writeErr } from './output.js';
import { loadProgram, type Program } from './program.js';
import { exitAlone } from './restart.js';

const BuildError = defineErrors({
	/** At least one mount's UI did not build; each kept the build it had. */
	BuildFailed: ({ mounts, of }: { mounts: string[]; of: number }) => ({
		message: `${mounts.length} of ${of} ${of === 1 ? 'page' : 'pages'} did not build: ${mounts.join(', ')}`,
		mounts,
	}),
});

/** The config file names Vite looks for, in its order. */
const VITE_CONFIGS = [
	'vite.config.js',
	'vite.config.mjs',
	'vite.config.ts',
	'vite.config.cjs',
	'vite.config.mts',
	'vite.config.cts',
];

function viteConfig(folder: string) {
	return VITE_CONFIGS.map((name) => join(folder, name)).find((file) =>
		existsSync(file),
	);
}

/** `error.code` of a Node file error. */
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * Build the page `index` into `mount`'s build in `home`, replacing it only when
 * Vite succeeds; or Vite's error, and the build that was there stays.
 */
async function buildPage(
	vite: string,
	home: string,
	mount: string,
	root: string,
	local: boolean,
): Promise<Result<void, string>> {
	const live = builtUi(home, mount);
	// A build key holds no dot, so neither folder can be another mount's build.
	const id = randomUUID().slice(0, 8);
	const fresh = `${live}.new-${id}`;
	const old = `${live}.old-${id}`;
	try {
		await mkdir(dirname(live), { recursive: true });
		// A framework may own Vite's builder and resolve generated files against
		// cwd. Let it run its normal CLI without changing the parent's cwd.
		if (local) {
			const cli = join(
				dirname(Bun.resolveSync('vite/package.json', home)),
				'bin/vite.js',
			);
			const child = Bun.spawn(
				[
					process.execPath,
					cli,
					'build',
					'--logLevel',
					'error',
					'--outDir',
					fresh,
				],
				{
					cwd: root,
					env: { ...process.env, EPICENTER_SCREEN_OUTPUT: fresh },
					stdout: 'inherit',
					stderr: 'pipe',
				},
			);
			const diagnostics = await new Response(child.stderr).text();
			if ((await child.exited) !== 0)
				throw new Error(diagnostics.trim() || `Vite failed building ${mount}`);
			if (diagnostics) process.stderr.write(diagnostics);
		} else {
			const { build } = await import(vite);
			await build({
				root,
				configFile: viteConfig(home) ?? false,
				base: './',
				logLevel: 'error',
				build: { outDir: fresh, emptyOutDir: true },
			});
		}
		// A config that changed Vite's input could leave the mount no page.
		if (!existsSync(join(fresh, 'index.html')))
			throw new Error('Vite wrote no index.html');
	} catch (cause) {
		await rm(fresh, { recursive: true, force: true });
		return Err(messageOf(cause));
	}
	try {
		await rename(live, old).catch((error: unknown) => {
			if (codeOf(error) !== 'ENOENT') throw error;
		});
		try {
			await rename(fresh, live);
		} catch (error) {
			await rename(old, live).catch(() => undefined);
			throw error;
		}
	} catch (cause) {
		await rm(fresh, { recursive: true, force: true });
		return Err(`the build could not replace the last one: ${messageOf(cause)}`);
	}
	await rm(old, { recursive: true, force: true });
	return Ok(undefined);
}

/** What `buildPages` says as each mount ends: built, or failed with Vite's error. */
export type BuildReport = (
	mount: string,
	outcome: { seconds: number; error?: string },
) => void;

const printReport: BuildReport = (mount, { seconds, error }) => {
	if (error === undefined)
		process.stdout.write(
			`${mount}: built in ${seconds < 1 ? `${Math.round(seconds * 1000)} ms` : `${seconds.toFixed(1)} s`}\n`,
		);
	else writeErr(`${mount}: failed\n${error}`);
};

/**
 * Build all mounts or the single path `only`,
 * into the home `home`'s `.epicenter/build/`. One that fails
 * keeps its last build and does not stop the rest; the answer is an error
 * naming each that failed.
 */
export async function buildPages(
	home: string,
	apps: Program['apps'],
	only?: string,
	report: BuildReport = printReport,
): Promise<Answer> {
	const pages = Object.entries(apps ?? {}).filter(
		([path]) => only === undefined || path === only,
	);
	if (!pages.length && only !== undefined)
		return ActionError.NotStarted({ message: `No app mounted at "${only}"` });
	if (!pages.length) return Ok('No apps to build.');
	let vite: string;
	try {
		vite = Bun.resolveSync('vite', home);
	} catch {
		return ActionError.NotStarted({
			message: "epicenter build needs vite in the home's package.json",
			next: 'bun add -d vite',
		});
	}
	const projects = pages.map(([mount, { index }]) => {
		const root = dirname(index);
		return { mount, root, local: root !== home && !!viteConfig(root) };
	});
	// Never race two builds writing to one framework's generated directory.
	const independent =
		projects.every((p) => p.local) &&
		new Set(projects.map((p) => realpathSync(p.root))).size === projects.length;
	const requested = Number(process.env.EPICENTER_BUILD_JOBS);
	const jobs =
		Number.isSafeInteger(requested) && requested > 0
			? requested
			: Math.min(8, Math.ceil(availableParallelism() / 2));
	const queue = projects.values();
	const failures = new Set<string>();
	async function worker() {
		for (const { mount, root, local } of queue) {
			const started = performance.now();
			const { error } = await buildPage(vite, home, mount, root, local);
			const seconds = (performance.now() - started) / 1000;
			if (error !== null) failures.add(mount);
			report(mount, error === null ? { seconds } : { seconds, error });
		}
	}
	await Promise.all(
		Array.from(
			{ length: independent ? Math.min(jobs, pages.length) : 1 },
			worker,
		),
	);
	const failed = projects
		.map((p) => p.mount)
		.filter((mount) => failures.has(mount));
	return failed.length
		? BuildError.BuildFailed({ mounts: failed, of: pages.length })
		: Ok(null);
}

/**
 * `epicenter build [<path>]`: load the home's program, as `serve check` does,
 * and build its apps. Exits 0 when every app built, 2 when nothing could start
 * (the program did not load, no such mount, no Vite), and 1 when one failed.
 */
export async function buildHome(home: Home, only?: string): Promise<never> {
	process.chdir(home.folder);
	const { apps, problem } = await loadProgram(home);
	let answer: Answer;
	if (problem !== undefined)
		answer = ActionError.NotStarted({ message: problem });
	else {
		prepareEpicenter(home.folder);
		answer = await buildPages(home.folder, apps, only).catch((cause) =>
			ActionError.Threw({ message: messageOf(cause) }),
		);
	}
	return exitAlone(printAnswer(answer));
}
