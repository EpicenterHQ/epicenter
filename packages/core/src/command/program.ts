/**
 * What serve loads when it starts, once: the home's `epicenter.ts`. The
 * whole program loads or none of it does: a module that throws, or
 * anything serve refuses (`programOf`), leaves serve with no actions and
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
import type { FetchHandler } from '../epicenter.js';
import { isPlainObject } from '../json.js';
import { isName, NAME_RULE } from '../name.js';
import { isMount } from '../paths.js';
import type { Home } from './home.js';
import { compileSchedules, type Schedule } from './schedules.js';

// TypeBox stores refinements on non-enumerable properties. Read getters once,
// preserving those properties and legal input names such as constructor.
function snapshot(value: unknown, actionInput = false): unknown {
	if (Array.isArray(value))
		return Object.freeze(value.map((item) => snapshot(item)));
	if (!isPlainObject(value)) return value;
	const copy = {};
	for (const key of Reflect.ownKeys(value)) {
		Object.defineProperty(copy, key, {
			enumerable: Object.prototype.propertyIsEnumerable.call(value, key),
			value: snapshot(Reflect.get(value, key)),
		});
	}
	// The listing promises a required array even when TypeBox omits it.
	if (actionInput && !Object.hasOwn(copy, 'required'))
		Object.defineProperty(copy, 'required', {
			enumerable: true,
			value: Object.freeze([]),
		});
	return Object.freeze(copy);
}

export function snapshotInput(input: unknown) {
	const schema = snapshot(input, true) as Action['input'];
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

/** Each address binds one callable and its validated schema for this program's lifetime. */
export type Program = {
	originHostname?: string;
	actions: Record<string, Record<string, RegisteredAction>>;
	apps: Readonly<Record<string, { index: string }>>;
	schedules?: readonly Schedule[];
	fetch?: FetchHandler;
	/** Why `epicenter.ts` did not load; then there are no actions. */
	problem?: string;
};

/** A program that did not load: no actions, and why. */
const refused = (problem: string): Program => ({
	actions: {},
	apps: {},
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
 * Whether `ui` is what `import page from './apps/notes/index.html'` gives under Bun:
 * an `HTMLBundle`, whose `index` is the page's path.
 */
const isPage = (ui: unknown): ui is { index: string } =>
	typeof ui === 'object' &&
	ui !== null &&
	typeof (ui as { index?: unknown }).index === 'string';

/** Validate the page before letting its scripts call actions. */
function checkedPage(name: string, ui: unknown, home: string) {
	if (!isPage(ui) || !isAbsolute(ui.index))
		return `apps[${name}] must be a page: import page from './apps/notes/index.html', then apps: { '${name}': page }`;
	// Vite builds the folder's index.html, and serve answers the mount with it.
	if (basename(ui.index) !== 'index.html')
		return `apps[${name}] must be a page named index.html, such as import page from './apps/notes/index.html'`;
	const folder = dirname(ui.index);
	if (holdsRecords(folder, home, real(folder)))
		return `apps[${name}] must be a page outside data/: its folder may not be the home or a folder in or around its data/`;
	return ui;
}

/**
 * The program in what `epicenter.ts` default-exported, with each action's
 * input schema compiled, or what serve refuses in it, one sentence each: no
 * action map, an invalid namespace or action name, a namespace that is
 * not a map, an action that is not a function, an
 * input schema TypeBox cannot compile, such as a raw `pattern` that is not
 * a regular expression, or an app that is not an imported `index.html` or
 * whose folder is the home `home` or holds its records. An MCP tool is
 * `<namespace>_<action>`, so a name with `_` would be read wrongly.
 */
export function programOf(exported: unknown, home: string): Program {
	// User-defined getters can fail while reading any part of a declaration.
	try {
		return register(exported, home);
	} catch (cause) {
		return refused(`epicenter.ts could not be registered: ${messageOf(cause)}`);
	}
}

function parseOriginHostname(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const parsed = URL.parse(value);
	if (
		!parsed ||
		(parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
		parsed.username !== '' ||
		parsed.password !== '' ||
		parsed.search !== '' ||
		parsed.hash !== '' ||
		(parsed.pathname !== '/' && parsed.pathname !== '') ||
		(value !== parsed.origin && value !== `${parsed.origin}/`)
	)
		return undefined;
	return parsed.hostname.toLowerCase();
}

function register(exported: unknown, home: string): Program {
	if (isPlainObject(exported) && Object.hasOwn(exported, 'ui'))
		return refused(
			'Rename ui to apps in epicenter.ts and upgrade @epicenter/core.',
		);
	const {
		actions: groups,
		apps = {},
		origin,
		schedules: declared,
		fetch: customFetch,
	} = isPlainObject(exported) ? exported : {};
	if (!isPlainObject(groups))
		return refused(
			'epicenter.ts must default-export defineEpicenter({ actions, apps })',
		);
	let originHostname: string | undefined;
	if (origin !== undefined) {
		originHostname = parseOriginHostname(origin);
		if (originHostname === undefined)
			return refused(
				`origin ${JSON.stringify(origin)} must be an http:// or https:// origin with no path, query, or hash`,
			);
	}
	if (customFetch !== undefined && typeof customFetch !== 'function')
		return refused('Expected fetch to be a function');
	const problems: string[] = [];
	if (!isPlainObject(apps))
		return refused('Expected apps to map paths to pages');
	const mounts: Record<string, { index: string }> = Object.create(null);
	for (const [path, page] of Object.entries(apps)) {
		if (
			!isMount(path) ||
			path === '/actions' ||
			path.startsWith('/actions/') ||
			('/' in apps && (path === '/assets' || path.startsWith('/assets/')))
		) {
			problems.push(`Invalid or reserved app mount: ${JSON.stringify(path)}`);
			continue;
		}
		const checked = checkedPage(path, page, home);
		if (typeof checked === 'string') problems.push(checked);
		else mounts[path] = checked;
	}
	const registered: Program['actions'] = Object.create(null);
	for (const [name, actions] of Object.entries(groups)) {
		if (name === 'serve' || name === 'build')
			problems.push(`The command reserves the name ${name}`);
		else if (name === 'then')
			problems.push('The browser reserves the namespace name then');
		else if (!isName(name))
			problems.push(
				`The namespace name ${JSON.stringify(name)} must be ${NAME_RULE}`,
			);
		if (!isPlainObject(actions)) {
			problems.push(`actions.${name} must be a registered action group`);
			continue;
		}
		const entries: Record<string, RegisteredAction> = Object.create(null);
		registered[name] = entries;
		for (const [action, run] of Object.entries(actions)) {
			if (action === 'then')
				problems.push(
					`actions.${name} uses the reserved browser action name then`,
				);
			else if (!isName(action))
				problems.push(
					`actions.${name} has the action ${JSON.stringify(action)}, which must be ${NAME_RULE}`,
				);
			const input: unknown =
				typeof run === 'function' ? (run as Partial<Action>).input : undefined;
			if (!isPlainObject(input)) {
				problems.push(
					`actions.${name}.${action} must be made with defineAction`,
				);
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
					`actions.${name}.${action} has an input schema that does not compile: ${error}`,
				);
			else entries[action] = entry;
		}
		Object.freeze(entries);
	}
	if (problems.length) return refused(problems.join('\n'));
	const program: Program = {
		actions: Object.freeze(registered),
		apps: Object.freeze(mounts),
		...(originHostname === undefined ? {} : { originHostname }),
		...(customFetch === undefined
			? {}
			: { fetch: customFetch as FetchHandler }),
	};
	if (declared === undefined) return program;
	const schedules = compileSchedules(program, declared);
	if (typeof schedules === 'string') return refused(schedules);
	return { ...program, schedules };
}
