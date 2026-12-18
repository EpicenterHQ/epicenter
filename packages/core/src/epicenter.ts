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
import type { Result } from 'wellcrafted/result';
import type { Action } from './action.js';
import type { PublicError } from './answer.js';
import type { DataDef } from './data.js';
import { isPlainObject } from './json.js';

/** The registration serve and browser clients use for each name in the home. */
export type App = {
	readonly description: string;
	readonly actions: { readonly [name: string]: Action };
	/**
	 * The app's UI: its `index.html`, imported. `epicenter build` builds the
	 * page's folder with Vite into `.epicenter/ui/<app>/`, and serve answers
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

/** Render a checked .md file as a complete, script-free HTML document.
 * The path is relative to the home. Return undefined for an unknown view.
 */
export type MarkdownView = (file: {
	path: string;
	text: string;
	view: string;
}) => string | undefined | Promise<string | undefined>;

/** A home's program: its apps and scheduled calls, by name. */
export type Epicenter<TApps extends Record<string, App> = Record<string, App>> =
	{
		readonly apps: TApps;
		readonly markdownView?: MarkdownView;
		readonly data?: Record<string, Collection>;
		readonly schedules?: Schedules;
		/** Only these addresses are candidates for MCP. Omit for no tools. */
		readonly mcp?: readonly ActionAddress<TApps>[];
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

// Without a top-level actions map the caller already supplied complete apps.
type Registrations<
	TApps,
	TActions extends Names<Group>,
	TPages extends Names<HTMLBundle>,
> = [TActions] extends [never]
	? TApps
	: {
			readonly [K in (keyof TActions | keyof TPages) & string]: {
				readonly description: string;
				readonly actions: K extends keyof TActions
					? Functions<TActions[K]>
					: Record<never, never>;
			} & (K extends keyof TPages ? { readonly ui: TPages[K] } : unknown);
		};

type Options<TApps extends ActionSources> = {
	markdownView?: MarkdownView;
	data?: Record<string, Collection>;
	mcp?: readonly ActionAddress<NoInfer<TApps>>[];
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
};

/**
 * Register actions by group and pages by name. Pages can call any group.
 * An action group may have no page and a page may have no action group.
 */
export function defineEpicenter<
	const TApps extends Names<App>,
	const TActions extends Names<Group> = never,
	const TPages extends Names<HTMLBundle> = Record<never, never>,
>(
	home: (
		| { apps: TApps; actions?: never }
		| {
				/** Each group names the commands, MCP tools and HTTP routes for its actions. */
				actions: TActions;
				/** Import each page's index.html to serve it under /apps/<name>/. */
				apps?: TPages;
		  }
	) &
		Options<Registrations<TApps, TActions, TPages>>,
): Epicenter<Registrations<TApps, TActions, TPages>>;
export function defineEpicenter(
	home:
		| Epicenter
		| ({
				actions: Record<string, Group>;
				apps?: Record<string, HTMLBundle>;
		  } & Pick<Epicenter, 'data' | 'mcp' | 'markdownView' | 'schedules'>),
): Epicenter {
	for (const key of Object.keys(home)) {
		if (
			![
				'actions',
				'apps',

				'markdownView',
				'data',
				'mcp',
				'schedules',
			].includes(key)
		)
			throw new TypeError(`Unknown defineEpicenter option: ${key}`);
	}
	if (!('actions' in home)) {
		return home;
	}
	const {
		actions,
		apps: pages = {},

		markdownView,
		data,
		mcp,
		schedules,
	} = home;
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
	if (Object.hasOwn(apps, 'serve') || Object.hasOwn(apps, 'build'))
		throw new TypeError('The command reserves the names serve and build');
	return { apps, markdownView, data, mcp, schedules };
}
