/** Build mounted pages with relative asset URLs. Replace a live build only after Vite succeeds. */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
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

/**
 * The part of Vite's JavaScript API a build uses. Vite is an optional peer,
 * so the library names no type from it: a home without Vite still
 * typechecks.
 */
type Vite = { build(config: Record<string, unknown>): Promise<unknown> };

/** The config file names Vite looks for, in its order. */
const VITE_CONFIGS = [
	'vite.config.js',
	'vite.config.mjs',
	'vite.config.ts',
	'vite.config.cjs',
	'vite.config.mts',
	'vite.config.cts',
];

/**
 * Vite as the home `home` installed it, or why there is none. It is resolved
 * from the home, not from this package, so the home's Vite builds with the
 * plugins its own `vite.config.ts` imports.
 */
async function viteOf(home: string): Promise<Result<Vite, string>> {
	let path: string;
	try {
		path = Bun.resolveSync('vite', home);
	} catch {
		return Err("epicenter build needs vite in the home's package.json");
	}
	try {
		return Ok((await import(path)) as Vite);
	} catch (cause) {
		return Err(`vite did not load: ${messageOf(cause)}`);
	}
}

/** `error.code` of a Node file error. */
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * Build the page `index` into `mount`'s build in `home`, replacing it only when
 * Vite succeeds; or Vite's error, and the build that was there stays.
 */
async function buildPage(
	vite: Vite,
	home: string,
	mount: string,
	index: string,
): Promise<Result<void, string>> {
	const live = builtUi(home, mount);
	// A build key holds no dot, so neither folder can be another mount's build.
	const id = randomUUID().slice(0, 8);
	const fresh = `${live}.new-${id}`;
	const old = `${live}.old-${id}`;
	const config = VITE_CONFIGS.map((name) => join(home, name)).find((file) =>
		existsSync(file),
	);
	try {
		await mkdir(dirname(live), { recursive: true });
		await vite.build({
			root: dirname(index),
			configFile: config ?? false,
			base: './',
			logLevel: 'error',
			build: { outDir: fresh, emptyOutDir: true },
		});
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
 * one after another, into the home `home`'s `.epicenter/build/`. One that fails
 * keeps its last build and does not stop the rest; the answer is an error
 * naming each that failed.
 */
export async function buildPages(
	home: string,
	ui: Program['ui'],
	only?: string,
	report: BuildReport = printReport,
): Promise<Answer> {
	const pages = Object.entries(ui ?? {}).filter(
		([path]) => only === undefined || path === only,
	);
	if (!pages.length && only !== undefined)
		return ActionError.NotStarted({ message: `No UI mounted at "${only}"` });
	if (!pages.length) return Ok('No UI to build.');
	const { data: vite, error } = await viteOf(home);
	if (error !== null)
		return ActionError.NotStarted({ message: error, next: 'bun add -d vite' });
	const failed: string[] = [];
	for (const [mount, { index }] of pages) {
		const started = performance.now();
		const { error } = await buildPage(vite, home, mount, index);
		const seconds = (performance.now() - started) / 1000;
		if (error !== null) failed.push(mount);
		report(mount, error === null ? { seconds } : { seconds, error });
	}
	return failed.length
		? BuildError.BuildFailed({ mounts: failed, of: pages.length })
		: Ok(null);
}

/**
 * `epicenter build [<path>]`: load the home's program, as `serve check` does,
 * and build its UIs. Exits 0 when every UI built, 2 when nothing could start
 * (the program did not load, no such mount, no Vite), and 1 when one failed.
 */
export async function buildHome(home: Home, only?: string): Promise<never> {
	process.chdir(home.folder);
	const { ui, problem } = await loadProgram(home);
	let answer: Answer;
	if (problem !== undefined)
		answer = ActionError.NotStarted({ message: problem });
	else {
		prepareEpicenter(home.folder);
		answer = await buildPages(home.folder, ui, only).catch((cause) =>
			ActionError.Threw({ message: messageOf(cause) }),
		);
	}
	return exitAlone(printAnswer(answer));
}
