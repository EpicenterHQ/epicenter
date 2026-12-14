/**
 * `epicenter build [<app>]`: build each app's UI, or one app's, with Vite,
 * into `.epicenter/ui/<app>/`, where serve answers it at `/apps/<app>/`.
 *
 * An app names its page, `ui: page` after `import page from
 * './ui/index.html'`, and Vite builds that page's folder. The library names
 * no framework: Vite reads the home's own `vite.config.ts`, so its plugins
 * come from there, and Vite itself is the home's dependency. Every URL is
 * relative (`base: './'`), since serve answers each app under its own
 * address.
 *
 * A build lands in a fresh folder beside the live one and replaces it only
 * when Vite succeeds, so a page that does not build leaves the screen serve
 * answers as it was. Serve reads the build on each request, so a rebuild
 * shows without a restart.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { Err, Ok, type Result } from 'wellcrafted/result';
import { ActionError, type Answer } from '../answer.js';
import { prepareEpicenter } from '../disk.js';
import { isName } from '../name.js';
import { epicenterPaths } from '../paths.js';
import type { Home } from './home.js';
import { printAnswer, writeErr } from './output.js';
import { loadProgram, type Program } from './program.js';
import { exitAlone } from './restart.js';

const BuildError = defineErrors({
	/** At least one app's UI did not build; each kept the build it had. */
	BuildFailed: ({ apps, of }: { apps: string[]; of: number }) => ({
		message: `${apps.length} of ${of} ${of === 1 ? 'app' : 'apps'} did not build: ${apps.join(', ')}`,
		apps,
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
		return Err(`vite did not load: ${extractErrorMessage(cause)}`);
	}
}

/** `error.code` of a Node file error. */
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * Build the page `index` into `app`'s build in `home`, replacing it only when
 * Vite succeeds; or Vite's error, and the build that was there stays.
 */
async function buildApp(
	vite: Vite,
	home: string,
	app: string,
	index: string,
): Promise<Result<void, string>> {
	const live = epicenterPaths(home).ui(app);
	// An app name holds no dot, so neither folder can be another app's build.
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
		// A config that changed Vite's input could leave the app no page.
		if (!existsSync(join(fresh, 'index.html')))
			throw new Error('Vite wrote no index.html');
	} catch (cause) {
		await rm(fresh, { recursive: true, force: true });
		return Err(extractErrorMessage(cause));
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
		return Err(
			`the build could not replace the last one: ${extractErrorMessage(cause)}`,
		);
	}
	await rm(old, { recursive: true, force: true });
	return Ok(undefined);
}

/** What `buildApps` says as each app ends: built, or failed with Vite's error. */
export type BuildReport = (
	app: string,
	outcome: { seconds: number; error?: string },
) => void;

const printReport: BuildReport = (app, { seconds, error }) => {
	if (error === undefined)
		process.stdout.write(
			`${app}: built in ${seconds < 1 ? `${Math.round(seconds * 1000)} ms` : `${seconds.toFixed(1)} s`}\n`,
		);
	else writeErr(`${app}: failed\n${error}`);
};

/**
 * Build the UI of every app in `apps` that names one, or only of `only`,
 * one after another, into the home `home`'s `.epicenter/ui/`. One that fails
 * keeps its last build and does not stop the rest; the answer is an error
 * naming each that failed.
 */
export async function buildApps(
	home: string,
	apps: Program['apps'],
	only?: string,
	report: BuildReport = printReport,
): Promise<Answer> {
	if (only !== undefined) {
		if (!isName(only) || !Object.hasOwn(apps, only))
			return ActionError.NotStarted({
				message: `There is no app "${only}"`,
				next: 'epicenter',
			});
		if (apps[only]?.ui === undefined)
			return ActionError.NotStarted({
				message: `${only} has no UI to build: its app returns no ui`,
			});
	}
	const pages = Object.entries(apps).flatMap(([name, app]) =>
		app.ui !== undefined && (only === undefined || name === only)
			? [[name, app.ui.index] as const]
			: [],
	);
	if (!pages.length) return Ok('No app has a UI to build.');
	const { data: vite, error } = await viteOf(home);
	if (error !== null)
		return ActionError.NotStarted({ message: error, next: 'bun add -d vite' });
	const failed: string[] = [];
	for (const [app, index] of pages) {
		const started = performance.now();
		const { error } = await buildApp(vite, home, app, index);
		const seconds = (performance.now() - started) / 1000;
		if (error !== null) failed.push(app);
		report(app, error === null ? { seconds } : { seconds, error });
	}
	return failed.length
		? BuildError.BuildFailed({ apps: failed, of: pages.length })
		: Ok(null);
}

/**
 * `epicenter build [<app>]`: load the home's program, as `serve check` does,
 * and build its UIs. Exits 0 when every UI built, 2 when nothing could start
 * (the program did not load, no such app, no Vite), and 1 when one failed.
 */
export async function buildHome(
	home: Home,
	only?: string,
	host = false,
): Promise<never> {
	process.chdir(home.folder);
	const { apps, problem } = await loadProgram(home, host);
	let answer: Answer;
	if (problem !== undefined)
		answer = ActionError.NotStarted({ message: problem });
	else {
		prepareEpicenter(home.folder);
		answer = await buildApps(home.folder, apps, only).catch((cause) =>
			ActionError.Threw({ message: extractErrorMessage(cause) }),
		);
	}
	return exitAlone(printAnswer(answer));
}
