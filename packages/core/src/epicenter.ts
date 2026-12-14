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
import type { Action, InputArgs } from './action.js';
import type { PublicError } from './answer.js';
import type { DataDef } from './data.js';
import type { Installation } from './installation.js';
import { isName } from './name.js';
import type { EncodedBlob, EncodedFile } from './upload.js';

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

type Definition<Name extends string, A extends App> = A | ((name: Name) => A);

function mountApp<const TName extends string, TApp extends App>(
	name: TName,
	definition: Definition<TName, TApp>,
) {
	if (name === 'then' || !isName(name))
		throw new Error(`Invalid app name: ${name}`);
	const app = 'actions' in definition ? definition : definition(name);
	const actions = Object.fromEntries(
		Object.entries(app.actions).map(([key, action]) => {
			if (key === 'then' || !isName(key))
				throw new Error(`Invalid action name: ${name}.${key}`);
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

type Apps = Record<string, App>;
type Definitions<T extends Apps, Taken = never> = {
	[K in keyof T]: K extends Taken ? never : Definition<K & string, T[K]>;
};
type Mounted<TApps extends Apps> = {
	[K in keyof TApps & string]: ReturnType<typeof mountApp<K, TApps[K]>>;
};

/** Mount a group by its keys, optionally extending a previously mounted group.
 * A factory receives its own key once, when its app is mounted.
 * The first group's callables keep their identity. No group can replace a name.
 */
export function mount<const TApps extends Apps>(apps: TApps): Mounted<TApps>;
export function mount<const TApps extends Apps>(
	apps: Definitions<TApps>,
): Mounted<TApps>;
export function mount<
	const TBase extends Mounted<Apps>,
	const TMore extends Apps,
>(base: TBase, more: Definitions<TMore, keyof TBase>): TBase & Mounted<TMore>;
/** Mount a single app when its address is supplied separately. */
export function mount<const TName extends string, TApp extends App>(
	name: TName,
	app: TApp,
): ReturnType<typeof mountApp<TName, TApp>>;
export function mount<const TName extends string, TApp extends App>(
	name: TName,
	create: (name: TName) => TApp,
): ReturnType<typeof mountApp<TName, TApp>>;
export function mount(
	first: string | Definitions<Apps>,
	second?: Definition<string, App> | Definitions<Apps>,
) {
	if (typeof first === 'string')
		return mountApp(first, second as Definition<string, App>);
	const base = second ? first : {};
	const group = (second ?? first) as Definitions<Apps>;
	return {
		...base,
		...Object.fromEntries(
			Object.entries(group).map(([name, app]) => {
				if (Object.hasOwn(base, name))
					throw new Error(`Duplicate app: ${name}`);
				return [name, mountApp(name, app)];
			}),
		),
	};
}

type ScheduledValue<T> = T extends Blob
	? EncodedBlob | string
	: T extends File[]
		? readonly EncodedFile[]
		: T;

type ScheduledInput<TInput> = keyof TInput extends never
	? Record<string, never>
	: { [K in keyof TInput]: ScheduledValue<TInput[K]> };

/** Schedule exactly this mounted action. The input type comes from the action alone. */
export function schedule<const TKey extends readonly [string, string], TInput>(
	cron: string,
	action: Action<TInput> & { readonly key: TKey },
	...[input = {} as ScheduledInput<TInput>]: InputArgs<
		ScheduledInput<NoInfer<TInput>>
	>
) {
	return { cron, action: action.key, input, target: action };
}

/** One scheduled call, with the input of its named action. */
type Schedule<TApps extends Record<string, App>> = {
	[AppName in keyof TApps & string]: {
		[ActionName in keyof TApps[AppName]['actions'] & string]: {
			readonly cron: string;
			readonly action: readonly [AppName, ActionName];
			readonly input: ScheduledInput<
				Parameters<TApps[AppName]['actions'][ActionName]>[0]
			>;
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

/** Opt in with a defineData handle, or supply a reader for a live collection. */
export type Collection = DataDef & {
	list(): Promise<
		readonly Result<{ id: string; body: string; path?: string }, PublicError>[]
	>;
};

/** A home's program: its apps and scheduled calls, by name. */
export type Epicenter<TApps extends Record<string, App> = Record<string, App>> =
	{
		readonly apps: TApps;
		readonly data?: Record<string, Collection>;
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
	data,
	schedules,
	installation,
}: {
	apps: TApps;
	/** Collections the home offers for read-only browsing. */
	data?: Record<string, Collection>;
	/** Pass readInstallation(import.meta.dir) to run schedules only on opted-in copies. */
	installation?: Installation;
	schedules?: Readonly<Record<string, Schedule<NoInfer<TApps>>>>;
}): Epicenter<TApps> => {
	const home = data === undefined ? { apps } : { apps, data };
	if (schedules === undefined) return home;
	// Older launchers only see schedules they may run. Current ones also
	// validate every declaration on copies where the scheduler stays idle.
	if (installation !== undefined && installation.runSharedJobs !== true) {
		return { ...home, inactiveSchedules: schedules };
	}
	return { ...home, schedules };
};
