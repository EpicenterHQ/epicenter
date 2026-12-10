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
import type { Action } from './action.js';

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

/** One scheduled call, with the input of its named action. */
type Schedule<TApps extends Record<string, App>> = {
	[AppName in keyof TApps & string]: {
		[ActionName in keyof TApps[AppName]['actions'] & string]: {
			readonly cron: string;
			readonly action: readonly [AppName, ActionName];
			readonly input: Parameters<TApps[AppName]['actions'][ActionName]>[0];
		};
	}[keyof TApps[AppName]['actions'] & string];
}[keyof TApps & string];

/** A home's program: its apps and scheduled calls, by name. */
export type Epicenter<TApps extends Record<string, App> = Record<string, App>> =
	{
		readonly apps: TApps;
		readonly schedules?: Readonly<
			Record<
				string,
				{
					readonly cron: string;
					readonly action: readonly [string, string];
					readonly input: unknown;
				}
			>
		>;
	};

/**
 * Define a home's program from its apps. Serve checks the names when it
 * loads the program; an app named `serve` or `build`, the command's own
 * words, is refused by the type.
 */
export const defineEpicenter = <
	const TApps extends Record<string, App> & { serve?: never; build?: never },
>({
	apps,
	schedules,
}: {
	apps: TApps;
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
}): Epicenter<TApps> =>
	schedules === undefined ? { apps } : { apps, schedules };
