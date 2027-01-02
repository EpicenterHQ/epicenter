import { types } from 'node:util';

/** Action namespaces are independent of the apps mounted by URL. */
import type { HTMLBundle } from 'bun';
import type { Result } from 'wellcrafted/result';

import type { Action } from './action.js';
import type { PublicError } from './answer.js';
import type { DataDef } from './data.js';
import { isPlainObject } from './json.js';

type Actions = Record<string, Record<string, Action>>;

type Arguments<Input> = undefined extends Input
	? { input?: NonNullable<Input> }
	: { input: Input };

/** The namespace.action names available in this specific set of actions. */
export type ActionAddress<Groups extends Actions> = Schedule<Groups>['action'];

type Schedule<Groups extends Actions> = {
	[A in keyof Groups & string]: {
		[K in keyof Groups[A] & string]: {
			readonly cron: string;
			readonly action: `${A}.${K}`;
		} & Arguments<Parameters<Groups[A][K]>[0]>;
	}[keyof Groups[A] & string];
}[keyof Groups & string];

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

/** Optional Web Fetch escape hatch for routes outside `/actions/` and mounted apps. */
export type FetchHandler = (
	request: Request,
) => Response | undefined | Promise<Response | undefined>;

export type Epicenter<
	A extends Actions = Actions,
	Apps extends Record<string, HTMLBundle> = Record<string, HTMLBundle>,
> = {
	readonly actions: A;
	readonly apps: Apps;
	readonly origin?: string;
	readonly schedules?: Schedules;
	readonly fetch?: FetchHandler;
};

/** Publish only explicitly named actions. App paths never enter the client or schedules. */
export function defineEpicenter<
	const A extends Actions & { serve?: never; build?: never; then?: never },
	const Apps extends Record<string, HTMLBundle> = Record<never, never>,
>(
	home: {
		actions: A;
		origin?: string;
		schedules?: Readonly<Record<string, Schedule<NoInfer<A>>>>;
		fetch?: FetchHandler;
	} & (keyof Apps extends never ? { apps?: Apps } : { apps: Apps }),
): Epicenter<A, Apps> {
	for (const key of Object.keys(home))
		if (!['origin', 'actions', 'apps', 'schedules', 'fetch'].includes(key))
			throw new TypeError(`Unknown defineEpicenter option: ${key}`);
	if (!isPlainObject(home.actions))
		throw new TypeError('Expected actions grouped by namespace');
	// Capture live ESM exports once, just like an explicit namespace spread.
	const actions = Object.fromEntries(
		Object.entries(home.actions).map(([name, value]) => {
			if (!isPlainObject(value) && !types.isModuleNamespaceObject(value))
				throw new TypeError(`Expected actions.${name} to be a namespace`);
			const group = { ...value };
			for (const [key, run] of Object.entries(group))
				if (typeof run !== 'function')
					throw new TypeError(
						`Expected actions.${name}.${key} to be an action`,
					);
			return [name, group];
		}),
	) as A;
	const apps = home.apps === undefined ? {} : home.apps;
	if (!isPlainObject(apps))
		throw new TypeError('Expected apps to map paths to pages');
	for (const [name, page] of Object.entries(apps))
		if (page === undefined)
			throw new TypeError(`Expected apps.${name} to be a page`);
	return { ...home, actions, apps: apps as Apps };
}
