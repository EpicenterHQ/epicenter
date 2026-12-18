/**
 * A home's program: what its root `epicenter.ts` default-exports, and the
 * one module serve imports.
 *
 * ```ts
 * export default defineEpicenter({
 *   apps: { flights: flights(data), writing: writing(data) },
 * });
 * ```
 *
 * An app is a function of what it uses that returns its description, its
 * actions and, when it has a UI, its `ui` page. Its name is its key in
 * `apps`: the command word (`epicenter flights daily`), the MCP tool prefix
 * (`flights_daily`) and the route (`/actions/flights/daily`).
 */
import type { HTMLBundle } from 'bun';
import type { Result } from 'wellcrafted/result';
import type { Action } from './action.js';
import type { PublicError } from './answer.js';
import type { DataDef } from './data.js';

/** An app as its function returns it: what it is for, and each action under its name. */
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
	 * return { description, actions, ui: page };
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

/**
 * Define a home's program from its apps. Serve checks the names when it
 * loads the program; an app named `serve` or `build`, the command's own
 * words, is refused by the type.
 */
export const defineEpicenter = <
	const TApps extends Record<string, App> & { serve?: never; build?: never },
>(home: {
	apps: TApps;
	markdownView?: MarkdownView;
	data?: Record<string, Collection>;
	mcp?: readonly ActionAddress<NoInfer<TApps>>[];
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
}): Epicenter<TApps> => home;
