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
import type { Installation } from './installation.js';
import { isName } from './name.js';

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

/** Give each callable the same [app, action] key its browser client uses.
 * Register the returned app under that name. Reusing a definition in another
 * app gives it a separate key without changing the original function.
 */
export function mount<const TName extends string, TApp extends App>(
	name: TName,
	app: TApp,
) {
	if (!isName(name)) throw new Error(`Invalid app name: ${name}`);
	const actions = Object.fromEntries(
		Object.entries(app.actions).map(([key, action]) => {
			if (!isName(key)) throw new Error(`Invalid action name: ${name}.${key}`);
			if ('key' in action) throw new Error(`Already mounted: ${name}.${key}`);
			const callable = Object.assign(action.bind(undefined), action, {
				key: Object.freeze([name, key]),
			});
			return [key, Object.freeze(callable)];
		}),
	) as {
		[K in keyof TApp['actions']]: TApp['actions'][K] & {
			readonly key: readonly [TName, K];
		};
	};
	return { ...app, actions };
}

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

type Schedules = Readonly<
	Record<
		string,
		{
			readonly cron: string;
			readonly action: readonly [string, string];
			readonly input: unknown;
		}
	>
>;

/** A home's program: its apps and scheduled calls, by name. */
export type Epicenter<TApps extends Record<string, App> = Record<string, App>> =
	{
		readonly apps: TApps;
		readonly schedules?: Schedules;
		/** Validated here, run on another installation. */
		readonly inactiveSchedules?: Schedules;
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
	installation,
}: {
	apps: TApps;
	/** Pass readInstallation(import.meta.dir) to run schedules only on opted-in copies. */
	installation?: Installation;
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
}): Epicenter<TApps> => {
	if (schedules === undefined) return { apps };
	// Older launchers only see schedules they may run. Current ones also
	// validate every declaration on copies where the scheduler stays idle.
	if (installation !== undefined && installation.runSharedJobs !== true) {
		return { apps, inactiveSchedules: schedules };
	}
	return { apps, schedules };
};
