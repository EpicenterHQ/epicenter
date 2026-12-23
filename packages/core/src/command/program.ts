/**
 * What serve loads when it starts, once: the home's `epicenter.ts`. The
 * whole program loads or none of it does: a module that throws, or
 * anything serve refuses (`programOf`), leaves serve with no apps and
 * that one problem. To run changed code, restart serve: `epicenter serve
 * restart` has serve load it in a throwaway process first (`restart.ts`).
 */
import { realpathSync } from 'node:fs';
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
	sep,
} from 'node:path';
import { pathToFileURL } from 'node:url';

import type { TSchema } from 'typebox';
import { Compile, type Validator } from 'typebox/compile';
import { messageOf } from 'wellcrafted/error';
import { Err, tryAsync, trySync } from 'wellcrafted/result';

import type { Action } from '../action.js';
import type { App, Collection } from '../epicenter.js';
import { isUploadField, type ObjectSchema } from '../field.js';
import { isPlainObject } from '../json.js';
import { isName, NAME_RULE } from '../name.js';
import type { Home } from './home.js';
import { compileSchedules, type Schedule } from './schedules.js';

// TypeBox stores refinements on non-enumerable properties. Read getters once,
// preserving those properties and legal input names such as constructor.
function snapshot(value: unknown): unknown {
	if (Array.isArray(value)) return Object.freeze(value.map(snapshot));
	if (!isPlainObject(value)) return value;
	const copy = {};
	for (const key of Reflect.ownKeys(value)) {
		Object.defineProperty(copy, key, {
			enumerable: Object.prototype.propertyIsEnumerable.call(value, key),
			value: snapshot(Reflect.get(value, key)),
		});
	}
	return Object.freeze(copy);
}

function snapshotInput(input: unknown) {
	const schema = snapshot(input) as Action['input'];
	const { properties, required } = schema;
	if (
		schema.type !== 'object' ||
		!isPlainObject(properties) ||
		!Object.values(properties).every(isPlainObject) ||
		!Array.isArray(required) ||
		!required.every(
			(key) => typeof key === 'string' && Object.hasOwn(properties, key),
		)
	)
		throw Error('Expected object properties and a required field list');

	// Older app bundles may have already constructed the schema.
	for (const [key, field] of Object.entries(properties)) {
		if ('x-epicenter-mcp' in field)
			throw Error(
				`Field "${key}" uses obsolete x-epicenter-mcp. Expose a narrower action instead.`,
			);
	}
	return schema;
}

export type RegisteredAction = Pick<Action, 'description' | 'input'> & {
	readonly key: readonly [string, string];
	readonly run: Action;
	readonly check: Validator;
};

type McpTool = {
	target: RegisteredAction;
	listing: { name: string; description: string; inputSchema: ObjectSchema };
};

/** Each address binds one callable and its validated schema for this program's lifetime. */
export type Program = {
	mcp: ReadonlyMap<string, McpTool>;
	data?: Record<string, Collection>;
	redirects?: Readonly<Record<string, string>>;
	apps: Record<
		string,
		Omit<App, 'actions'> & { actions: Record<string, RegisteredAction> }
	>;
	schedules?: readonly Schedule[];
	/** Why `epicenter.ts` did not load; then there are no apps. */
	problem?: string;
};

/** A program that did not load: no apps, and why. */
const refused = (problem: string): Program => ({
	apps: {},
	mcp: new Map(),
	problem,
});

/** Import `<folder>/epicenter.ts`. Never throws. */
export async function loadProgram({ folder }: Home): Promise<Program> {
	// Paths inside the home read the same on every computer.
	const fromHome = (message: string) =>
		message.replaceAll(`${folder}${sep}`, '');
	const { data: loaded, error } = await tryAsync({
		try: async () => {
			return (await import(pathToFileURL(join(folder, 'epicenter.ts')).href))
				.default;
		},
		catch: (cause) =>
			Err(`epicenter.ts did not load: ${fromHome(messageOf(cause))}`),
	});
	if (error !== null) return refused(error);
	return programOf(loaded, folder);
}

/**
 * Whether `inner` is `outer` or inside it. Both are absolute and hold no
 * `..`, as `resolve` and `realpath` give them, so a folder named `..build`
 * is a name like any other.
 */
export const within = (outer: string, inner: string) =>
	inner === outer ||
	inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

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
 * Whether the folder `ui` and the home `home`'s data/ hold one another, as
 * written or with links followed, which covers the home itself and any
 * folder around it. `ui` is a page's folder, which `epicenter build` builds,
 * or a build, which serve answers from. A page there may call every action,
 * so such a folder would trust whatever is saved in it, such as an
 * attachment. `home` is the home's real path, and `followed` is where `ui`
 * leads: loading follows it as far as it exists, and a request passes the
 * folder it serves from, so a build that became a link since serve loaded
 * is caught then.
 *
 * This judges the path named, not every way to reach the folder: it does
 * not look for a link inside data/ that leads into a UI folder, and a link
 * under data/ that leads out is refused only when `ui` is written through
 * it.
 */
export function holdsRecords(ui: string, home: string, followed: string) {
	const data = join(home, 'data');
	return [resolve(ui), followed].some((folder) =>
		[resolve(data), real(data)].some(
			(records) => within(records, folder) || within(folder, records),
		),
	);
}

/**
 * Whether `ui` is what `import page from './ui/index.html'` gives under Bun:
 * an `HTMLBundle`, whose `index` is the page's path.
 */
const isPage = (ui: unknown): ui is { index: string } =>
	typeof ui === 'object' &&
	ui !== null &&
	typeof (ui as { index?: unknown }).index === 'string';

/** What serve refuses in an app's `ui`, or undefined. */
function uiProblem(name: string, ui: unknown, home: string) {
	if (!isPage(ui) || !isAbsolute(ui.index))
		return `apps.${name}.ui must be a page: import page from './ui/index.html', then apps: { ${name}: page }`;
	// Vite builds the folder's index.html, and serve answers /apps/<app>/ with it.
	if (basename(ui.index) !== 'index.html')
		return `apps.${name}.ui must be a page named index.html, such as import page from './ui/index.html'`;
	const folder = dirname(ui.index);
	if (holdsRecords(folder, home, real(folder)))
		return `apps.${name}.ui must be a page outside data/: its folder may not be the home or a folder in or around its data/`;
	return undefined;
}

/**
 * The program in what `epicenter.ts` default-exported, with each action's
 * input schema compiled, or what serve refuses in it, one sentence each: no
 * registrations, an app or action name that is not a name, an app that is
 * not `{ description, actions }`, an action that is not a function, an
 * input schema TypeBox cannot compile, such as a raw `pattern` that is not
 * a regular expression, or a `ui` that is not an imported `index.html` or
 * whose folder is the home `home` or holds its records. An MCP tool is
 * `<app>_<action>`, so a name with `_` would be read wrongly.
 */
export function programOf(exported: unknown, home: string): Program {
	// User-defined getters can fail while reading any part of a declaration.
	try {
		return register(exported, home);
	} catch (cause) {
		return refused(`epicenter.ts could not be registered: ${messageOf(cause)}`);
	}
}

function register(exported: unknown, home: string): Program {
	const {
		registrations: apps,
		mcp = [],
		schedules: declared,
		data,
		redirects: declaredRedirects,
	} = isPlainObject(exported) ? exported : {};
	if (!isPlainObject(apps))
		return refused(
			'epicenter.ts must default-export defineEpicenter({ actions, apps })',
		);
	if (!Array.isArray(mcp))
		return refused('Expected mcp to be an array of app.action names');
	const problems: string[] = [];
	const registered: Program['apps'] = Object.create(null);
	for (const [name, app] of Object.entries(apps)) {
		if (name === 'serve' || name === 'build')
			problems.push(`The command reserves the name ${name}`);
		else if (name === 'then')
			problems.push('The browser reserves the app name then');
		else if (!isName(name))
			problems.push(
				`The app name ${JSON.stringify(name)} must be ${NAME_RULE}`,
			);
		const actions = isPlainObject(app) ? app.actions : undefined;
		if (!isPlainObject(actions)) {
			problems.push(`apps.${name} must be a registered action group`);
			continue;
		}
		const { description, ui } = app as App;
		if (ui !== undefined) {
			const problem = uiProblem(name, ui, home);
			if (problem !== undefined) problems.push(problem);
		}
		const entries: Record<string, RegisteredAction> = Object.create(null);
		registered[name] = Object.freeze({ description, ui, actions: entries });
		for (const [action, run] of Object.entries(actions)) {
			if (action === 'then')
				problems.push(
					`apps.${name} uses the reserved browser action name then`,
				);
			else if (!isName(action))
				problems.push(
					`apps.${name} has the action ${JSON.stringify(action)}, which must be ${NAME_RULE}`,
				);
			const input: unknown =
				typeof run === 'function' ? (run as Partial<Action>).input : undefined;
			if (!isPlainObject(input)) {
				problems.push(`apps.${name}.${action} must be made with defineAction`);
				continue;
			}
			const { data: entry, error } = trySync({
				try: (): RegisteredAction => {
					const schema = snapshotInput(input);
					const fn = run as Action;
					return Object.freeze({
						key: Object.freeze([name, action] as const),
						run: fn,
						description: fn.description,
						input: schema,
						check: Compile(schema as TSchema),
					});
				},
				catch: (cause) => Err(messageOf(cause)),
			});
			if (error !== null)
				problems.push(
					`apps.${name}.${action} has an input schema that does not compile: ${error}`,
				);
			else entries[action] = entry;
		}
		Object.freeze(entries);
	}
	if (problems.length) return refused(problems.join('\n'));
	// Resolve grants against the captured actions, never the app's getters.
	const tools = new Map<string, McpTool>();
	for (const address of mcp) {
		if (typeof address !== 'string')
			return refused('Expected an app.action name in mcp');
		const [app, key, extra] = address.split('.');
		const target =
			app && key && extra === undefined && registered[app]?.actions[key];
		if (!target) return refused(`Unknown MCP tool: ${address}`);
		const name = `${app}_${key}`;
		if (tools.has(name)) return refused(`Duplicate MCP tool: ${address}`);
		const { input, description } = target;
		const properties = Object.fromEntries(
			Object.entries(input.properties).filter(
				([, field]) => !isUploadField(field),
			),
		);
		const missing = input.required.find(
			(key) => !Object.hasOwn(properties, key),
		);
		if (missing !== undefined)
			return refused(
				`Cannot expose ${address} through MCP: required input "${missing}" is an upload`,
			);
		tools.set(name, {
			target,
			listing: { name, description, inputSchema: { ...input, properties } },
		});
	}
	const program: Program = { apps: Object.freeze(registered), mcp: tools };
	if (data !== undefined) {
		if (!isPlainObject(data))
			return refused('Expected data to name collections');
		const readers: Record<string, Collection> = Object.create(null);
		for (const [key, collection] of Object.entries(data)) {
			if (!isName(key) || !isPlainObject(collection))
				return refused(`Invalid collection at data.${key}`);
			const { description, fields, list } = collection;
			if (
				typeof description !== 'string' ||
				!isPlainObject(fields) ||
				typeof list !== 'function'
			)
				return refused(
					`Expected a collection with description, fields and list at data.${key}`,
				);
			readers[key] = {
				description,
				fields: snapshot(fields) as Collection['fields'],
				list: list.bind(collection),
			};
		}
		program.data = Object.freeze(readers);
	}
	if (declaredRedirects !== undefined) {
		if (!isPlainObject(declaredRedirects))
			return refused('Expected redirects to map local paths to targets');
		const redirects: Record<string, string> = Object.create(null);
		for (const [from, to] of Object.entries(declaredRedirects)) {
			if (
				!from.startsWith('/') ||
				from.startsWith('//') ||
				/[\r\n?#]/.test(from)
			)
				return refused(
					`Redirect source ${JSON.stringify(from)} must be a local path starting with /`,
				);
			if (from === '/mcp' || from.startsWith('/actions/'))
				return refused(`Cannot redirect reserved path ${JSON.stringify(from)}`);
			if (
				typeof to !== 'string' ||
				!to.startsWith('/') ||
				to.startsWith('//') ||
				/[\r\n]/.test(to)
			)
				return refused(
					`Redirect target for ${JSON.stringify(from)} must be a local path starting with /`,
				);
			if (from === to)
				return refused(
					`Redirect ${JSON.stringify(from)} cannot point to itself`,
				);
			redirects[from] = to;
		}
		program.redirects = Object.freeze(redirects);
	}
	if (declared === undefined) return program;
	const schedules = compileSchedules(program, declared);
	if (typeof schedules === 'string') return refused(schedules);
	return { ...program, schedules };
}
