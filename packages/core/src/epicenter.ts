/**
 * A home's program: what its root `epicenter.ts` default-exports, and the
 * one module serve imports.
 *
 * ```ts
 * export default defineEpicenter({
 *   actions: { flights: flights(data) },
 *   ui: { '/trips': page },
 * });
 * ```
 *
 * An action group's key names the command (`epicenter flights daily`),
 * MCP tool prefix (`flights_daily`) and route (`/actions/flights/daily`).
 * Pages mount independently at URL paths.
 */
import type { HTMLBundle } from 'bun';
import type { Result } from 'wellcrafted/result';

import type { Action } from './action.js';
import type { PublicError } from './answer.js';
import type { DataDef } from './data.js';
import { isPlainObject } from './json.js';

/** The registration serve and browser clients use for each name in the home. */
export type App = {
	readonly description: string;
	readonly actions: { readonly [name: string]: Action };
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

/** A read-only collection with an individual result for each record. */
export type Collection = DataDef & {
	list(): Promise<
		readonly Result<{ id: string; body: string; path?: string }, PublicError>[]
	>;
};

/** Optional Web Fetch escape hatch for routes not handled by actions or mounted pages. */
export type FetchHandler = (
	request: Request,
) => Response | undefined | Promise<Response | undefined>;

/** Action groups, mounted screens, schedules, and custom HTTP handling. */
export type Epicenter<TApps extends Record<string, App> = Record<string, App>> =
	{
		readonly registrations: TApps;
		/** Trusted pages by mount path. Each may call every action. */
		readonly ui?: Readonly<Record<`/${string}`, HTMLBundle>>;
		/** Optional public URL for remote access (e.g. `'https://studio.example.com:4747'`). */
		readonly origin?: string;
		readonly schedules?: Schedules;
		/** Optional Web Fetch handler for routes not handled by actions or mounted pages. */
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

type Registrations<A extends Names<Group>> = {
	readonly [K in keyof A & string]: {
		readonly description: string;
		readonly actions: Functions<A[K]>;
	};
};

type Options<TApps extends ActionSources> = {
	origin?: string;
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
	fetch?: FetchHandler;
};

/**
 * Register actions by group and pages by URL path. Pages can call any group.
 * An action group may have no page and a page may have no action group.
 */
type Home<A extends Names<Group>> = {
	actions: A;
	ui?: Epicenter['ui'];
} & Options<Registrations<A>>;

export function defineEpicenter<const A extends Names<Group>>(
	home: Home<A>,
): Epicenter<Registrations<A>>;
export function defineEpicenter(home: Home<Names<Group>>): Epicenter {
	for (const key of Object.keys(home)) {
		if (!['origin', 'actions', 'ui', 'schedules', 'fetch'].includes(key))
			throw new TypeError(`Unknown defineEpicenter option: ${key}`);
	}
	const { origin, actions, ui = {}, schedules, fetch } = home;
	if (!isPlainObject(actions))
		throw new TypeError('Expected actions to name action groups');
	if (!isPlainObject(ui))
		throw new TypeError('Expected ui to map paths to pages');
	const registrations: Record<string, App> = Object.create(null);
	for (const [name, group] of Object.entries(actions)) {
		if (!isPlainObject(group))
			throw new TypeError(`Expected actions.${name} to be an action group`);
		if (isDescribed(group)) {
			if (!isPlainObject(group.actions) || 'ui' in group)
				throw new TypeError(
					`Expected actions.${name} to contain a description and actions only`,
				);
			registrations[name] = {
				description: group.description,
				actions: group.actions,
			};
		} else registrations[name] = { description: name, actions: group };
	}
	return { registrations, ui, origin, schedules, fetch };
}
