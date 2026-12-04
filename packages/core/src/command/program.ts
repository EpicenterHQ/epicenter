/**
 * What serve loads when it starts, once: the home's `epicenter.ts`. The
 * whole program loads or none of it does: a module that throws, or
 * anything serve refuses (`programOf`), leaves serve with no apps and
 * that one problem. To run changed code, restart serve.
 */
import { realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TSchema } from 'typebox';
import { Compile, type Validator } from 'typebox/compile';
import { extractErrorMessage } from 'wellcrafted/error';
import { Err, tryAsync, trySync } from 'wellcrafted/result';
import type { Action } from '../action.ts';
import type { App, Epicenter } from '../epicenter.ts';
import { isPlainObject } from '../json.ts';
import { isName, NAME_RULE } from '../name.ts';
import { compileSchedules, type Schedule } from './schedules.ts';

/** The home's program as serve answers from it. */
export type Program = {
	apps: Record<string, App>;
	schedules?: readonly Schedule[];
	/**
	 * Each action's input schema, compiled once when the program loaded.
	 * Every call runs this checker, so one that compiled cannot fail a call.
	 */
	inputChecks: ReadonlyMap<Action, Validator>;
	/** Why `epicenter.ts` did not load; then there are no apps. */
	problem?: string;
};

/** A program that did not load: no apps, and why. */
const refused = (problem: string): Program => ({
	apps: {},
	inputChecks: new Map(),
	problem,
});

/** Import `<folder>/epicenter.ts`. Never throws. */
export async function loadProgram(folder: string): Promise<Program> {
	// Paths inside the home read the same on every computer.
	const fromHome = (message: string) =>
		message.replaceAll(`${folder}${sep}`, '');
	const { data: module, error } = await tryAsync({
		try: (): Promise<{ default?: unknown }> =>
			import(pathToFileURL(join(folder, 'epicenter.ts')).href),
		catch: (cause) =>
			Err(`epicenter.ts did not load: ${fromHome(extractErrorMessage(cause))}`),
	});
	if (error !== null) return refused(error);
	return programOf(module.default, folder);
}

/** Whether `inner` is `outer` or inside it. */
const within = (outer: string, inner: string) => {
	const path = relative(outer, inner);
	return path === '' || (!path.startsWith('..') && !isAbsolute(path));
};

/** `path` with its links followed as far as they exist, so a link cannot hide where it leads. */
function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		const parent = resolve(path, '..');
		return parent === path ? path : join(real(parent), relative(parent, path));
	}
}

/**
 * Whether the UI folder `ui` is the home `home`, holds it, or is in or
 * around its data/. A page there may call every action, so such a folder
 * would trust whatever is saved in it, such as an attachment. Links are
 * followed before comparing, so serve asks again on every request: a folder
 * that became a link since serve loaded is caught then.
 */
export function holdsRecords(ui: string, home: string) {
	const [folder, root, data] = [real(ui), real(home), real(join(home, 'data'))];
	return within(folder, root) || within(data, folder) || within(folder, data);
}

/** What serve refuses in an app's `ui`, or undefined. */
function uiProblem(name: string, ui: unknown, home?: string) {
	if (typeof ui !== 'string' || !isAbsolute(ui))
		return `apps.${name}.ui must be an absolute path, such as join(import.meta.dir, 'ui/dist')`;
	if (home !== undefined && holdsRecords(ui, home))
		return `apps.${name}.ui must be a build folder, not the home or a folder in or around its data/`;
	return undefined;
}

/**
 * The program in what `epicenter.ts` default-exported, with each action's
 * input schema compiled, or what serve refuses in it, one sentence each: no
 * `apps` object, an app or action name that is not a name, an app that is
 * not `{ description, actions }`, an action that is not a function, an
 * input schema TypeBox cannot compile, such as a raw `pattern` that is not
 * a regular expression, or a `ui` that is not an absolute path or that is
 * the home `home` or holds its records. An MCP tool is `<app>_<action>`, so
 * a name with `_` would be read wrongly.
 */
export function programOf(exported: unknown, home?: string): Program {
	const apps = isPlainObject(exported) ? exported.apps : undefined;
	if (!isPlainObject(apps))
		return refused(
			'epicenter.ts must default-export defineEpicenter({ apps })',
		);
	const problems: string[] = [];
	const inputChecks = new Map<Action, Validator>();
	for (const [name, app] of Object.entries(apps)) {
		if (!isName(name))
			problems.push(
				`The app name ${JSON.stringify(name)} must be ${NAME_RULE}`,
			);
		const actions = isPlainObject(app) ? app.actions : undefined;
		if (!isPlainObject(actions)) {
			problems.push(
				`apps.${name} must be what its app returns: { description, actions }`,
			);
			continue;
		}
		if ((app as Partial<App>).ui !== undefined) {
			const problem = uiProblem(name, (app as Partial<App>).ui, home);
			if (problem !== undefined) problems.push(problem);
		}
		for (const [action, run] of Object.entries(actions)) {
			if (!isName(action))
				problems.push(
					`apps.${name} has the action ${JSON.stringify(action)}, which must be ${NAME_RULE}`,
				);
			const input: unknown =
				typeof run === 'function' ? (run as Partial<Action>).input : undefined;
			if (!isPlainObject(input)) {
				problems.push(`apps.${name}.${action} must be made with defineAction`);
				continue;
			}
			const { data: check, error } = trySync({
				try: () => Compile(input as TSchema),
				catch: (cause) => Err(extractErrorMessage(cause)),
			});
			if (error !== null)
				problems.push(
					`apps.${name}.${action} has an input schema that does not compile: ${error}`,
				);
			else inputChecks.set(run as Action, check);
		}
	}
	if (problems.length) return refused(problems.join('\n'));
	const program = { apps: (exported as Epicenter).apps, inputChecks };
	if (!isPlainObject(exported) || exported.schedules === undefined)
		return program;
	const schedules = compileSchedules(program, exported.schedules);
	return typeof schedules === 'string'
		? refused(schedules)
		: { ...program, schedules };
}
