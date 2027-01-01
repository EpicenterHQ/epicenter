/**
 * A home's program: what its root `epicenter.ts` default-exports, and the
 * one module serve imports.
 *
 * ```ts
 * export default defineEpicenter({
 *   actions: { flights: flights(data) },
 *   apps: { flights: page },
 * });
 * ```
 *
 * An action group's key names the command (`epicenter flights daily`),
 * MCP tool prefix (`flights_daily`) and route (`/actions/flights/daily`).
 * Each page has its own key, used in `/apps/flights/`.
 */
import type { HTMLBundle } from 'bun';
import { Err, Ok, type Result } from 'wellcrafted/result';

import type { Action } from './action.js';
import type { PublicError } from './answer.js';
import type { Collection as Records } from './collection.js';
import type { DataDef } from './data.js';
import { isPlainObject } from './json.js';

/** The registration serve and browser clients use for each name in the home. */
export type App = {
	readonly description: string;
	readonly actions: { readonly [name: string]: Action };
	/**
	 * The app's UI: its `index.html`, imported. `epicenter build` builds the
	 * page's folder with Vite into `.epicenter/build/<app>/`, and serve answers
	 * that build at `/apps/<app>/`. A page there may call every action in the
	 * home, so naming one is a grant; serve refuses a page whose folder is
	 * the home or in or around its `data/`. An app without one has no UI.
	 *
	 * ```ts
	 * import page from './ui/index.html';
	 *
	 * defineEpicenter({ actions, apps: { flights: page } });
	 * ```
	 */
	readonly ui?: HTMLBundle;
};

type Arguments<Input> = keyof Input extends never
	? { input?: Record<string, never> }
	: Partial<Input> extends Input
		? { input?: Input }
		: { input: Input };

type ActionSources = Record<string, Pick<App, 'actions'>>;

/** The app.action names available in this specific set of apps. */
export type ActionAddress<Apps extends ActionSources> =
	Schedule<Apps>['action'];

type Schedule<Apps extends ActionSources> = {
	[A in keyof Apps & string]: {
		[K in keyof Apps[A]['actions'] & string]: {
			readonly cron: string;
			readonly action: `${A}.${K}`;
		} & Arguments<Parameters<Apps[A]['actions'][K]>[0]>;
	}[keyof Apps[A]['actions'] & string];
}[keyof Apps & string];

type Schedules = Readonly<
	Record<
		string,
		{ readonly cron: string; readonly action: string; readonly input?: unknown }
	>
>;

/** Opt in with a defineData handle, or supply a reader for a live collection. */
export type Collection = DataDef & {
	list(): Promise<
		readonly Result<{ id: string; body: string; path?: string }, PublicError>[]
	>;
};

/** Optional Web Fetch escape hatch for routes outside `/actions/` and `/apps/`. */
export type FetchHandler = (
	request: Request,
) => Response | undefined | Promise<Response | undefined>;

/** A home's program: its apps and scheduled calls, by name. */
export type Epicenter<TApps extends Record<string, App> = Record<string, App>> =
	{
		readonly registrations: TApps;
		/** Optional public URL for remote access (e.g. `'https://studio.example.com:4747'`). */
		readonly origin?: string;
		readonly data?: Record<string, Collection>;
		readonly schedules?: Schedules;
		/** Optional Web Fetch handler for routes outside `/actions/` and `/apps/`. */
		readonly fetch?: FetchHandler;
	};

type Names<T> = Record<string, T> & { serve?: never; build?: never };

type DescribedGroup = Pick<App, 'description' | 'actions'> & { ui?: never };
type Group = App['actions'] | DescribedGroup;
type Functions<G> = G extends DescribedGroup
	? G['actions']
	: G extends App['actions']
		? G
		: never;

function isDescribed(group: Group): group is DescribedGroup {
	return typeof group.description === 'string';
}

type Registrations<
	TActions extends Names<Group>,
	TPages extends Names<HTMLBundle>,
> = {
	readonly [K in (keyof TActions | keyof TPages) & string]: {
		readonly description: string;
		readonly actions: K extends keyof TActions
			? Functions<TActions[K]>
			: Record<never, never>;
	} & (K extends keyof TPages ? { readonly ui: TPages[K] } : unknown);
};

// Studio's reader needs the key alongside its body. Keep that projection
// at registration so application records have only get, entries and write.
type Registration = Collection | (DataDef & Pick<Records, 'entries'>);
function reader(name: string, registration: Registration): Collection {
	if ('list' in registration) return registration;
	const { description, fields, entries } = registration;
	return {
		description,
		fields,
		async list() {
			const result = await entries();
			if (result.error) return [Err(result.error)];
			return result.data.map(([id, value]) =>
				Ok({
					...value.fields,
					id,
					body: value.body,
					path: 'data/' + name + '/' + id + '.md',
				}),
			);
		},
	};
}

type Options<TApps extends ActionSources> = {
	origin?: string;
	data?: Record<string, Registration>;
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
	fetch?: FetchHandler;
};

/**
 * Register actions by group and pages by name. Pages can call any group.
 * An action group may have no page and a page may have no action group.
 */
type Home<A extends Names<Group>, P extends Names<HTMLBundle>> = {
	actions: A;
	apps?: P;
} & Options<Registrations<A, P>>;

export function defineEpicenter<
	const A extends Names<Group>,
	const P extends Names<HTMLBundle> = Record<never, never>,
>(home: Home<A, P>): Epicenter<Registrations<A, P>>;
export function defineEpicenter(
	home: Home<Names<Group>, Names<HTMLBundle>>,
): Epicenter {
	for (const key of Object.keys(home)) {
		if (
			!['origin', 'actions', 'apps', 'data', 'schedules', 'fetch'].includes(key)
		)
			throw new TypeError(`Unknown defineEpicenter option: ${key}`);
	}
	const { origin, actions, apps: pages = {}, data, schedules, fetch } = home;
	if (!isPlainObject(actions))
		throw new TypeError('Expected actions to name action groups');
	if (!isPlainObject(pages)) throw new TypeError('Expected apps to name pages');
	const apps: Record<string, App> = Object.create(null);
	for (const [name, group] of Object.entries(actions)) {
		if (!isPlainObject(group))
			throw new TypeError(`Expected actions.${name} to be an action group`);
		if (isDescribed(group)) {
			if (!isPlainObject(group.actions) || 'ui' in group)
				throw new TypeError(
					`Expected actions.${name} to contain a description and actions only`,
				);
			apps[name] = { description: group.description, actions: group.actions };
		} else apps[name] = { description: name, actions: group };
	}
	for (const [name, ui] of Object.entries(pages)) {
		if (ui === undefined)
			throw new TypeError(`Expected apps.${name} to be a page`);
		apps[name] = { ...(apps[name] ?? { description: name, actions: {} }), ui };
	}
	const readers =
		data &&
		Object.fromEntries(
			Object.entries(data).map(([name, item]) => [name, reader(name, item)]),
		);
	return { registrations: apps, origin, data: readers, schedules, fetch };
}
