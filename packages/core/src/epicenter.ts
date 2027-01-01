import { types } from 'node:util';

/** Action namespaces are independent of the screens mounted by URL. */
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

/** Optional Web Fetch escape hatch for routes outside `/actions/` and mounted screens. */
export type FetchHandler = (
	request: Request,
) => Response | undefined | Promise<Response | undefined>;

export type Epicenter<
	A extends Actions = Actions,
	U extends Record<string, HTMLBundle> = Record<string, HTMLBundle>,
> = {
	readonly actions: A;
	readonly ui: U;
	readonly origin?: string;
	readonly schedules?: Schedules;
	readonly fetch?: FetchHandler;
};

/** Publish only explicitly named actions. UI names never enter the client or schedules. */
export function defineEpicenter<
	const A extends Actions & { serve?: never; build?: never; then?: never },
	const U extends Record<string, HTMLBundle> = Record<never, never>,
>(
	home: {
		actions: A;
		origin?: string;
		schedules?: Readonly<Record<string, Schedule<NoInfer<A>>>>;
		fetch?: FetchHandler;
	} & (keyof U extends never ? { ui?: U } : { ui: U }),
): Epicenter<A, U> {
	for (const key of Object.keys(home))
		if (!['origin', 'actions', 'ui', 'schedules', 'fetch'].includes(key))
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
	const ui = home.ui === undefined ? {} : home.ui;
	if (!isPlainObject(ui)) throw new TypeError('Expected ui to name pages');
	for (const [name, page] of Object.entries(ui))
		if (page === undefined)
			throw new TypeError(`Expected ui.${name} to be a page`);
	return { ...home, actions, ui: ui as U };
}
