/**
 * What a page imports: the client that calls a home's actions through serve,
 * with TanStack Query options on every action, and the helpers a page shares
 * with the home. Nothing here loads Bun or Node.
 *
 * ```ts
 * import { connect } from '@epicenter/core/browser';
 * import type home from '../../../../epicenter.ts';
 *
 * const { flights } = connect<typeof home>();
 * createQuery(() => flights.idea.query({ id: 'tokyo-spring' })); // key ['flights', 'idea', [{ id }]]
 * createMutation(() => flights['set-pinned'].mutation);           // key ['flights', 'set-pinned']
 * await flights.daily({}, { onUpdate: (update) => show(update) }); // a plain call
 * ```
 *
 * The home is imported as a type, so the page's bundle carries no app code.
 * Each call posts its input to `/actions/<app>/<action>` and resolves to a
 * Result: what the action returned, the action's own error,
 * or one of the platform's: `NotStarted` (it never began), `Threw` (it began
 * and threw) or `Unreachable` (the outcome is unknown). A call never throws:
 * an input JSON cannot carry, such as a BigInt, is `NotStarted`, since
 * nothing was sent. An error does not say what persisted; a page rereads
 * its records to learn that.
 *
 * The client already knows each app's and action's name, since it posts to
 * them, so a cache key is built from those names as the action defines them,
 * and a page never lists its actions again to get one. Whether an action is
 * observed or run is the page's choice, made where it uses it. The options
 * come from Wellcrafted's `resultQueryOptions` and `resultMutationOptions`:
 * `Ok` resolves with its data and `Err` reaches TanStack's error channel
 * with the action's typed error.
 *
 * The client is a Proxy, and neither it nor an app on it answers `then`, so
 * `await connect()` is the client itself and never a call. An app or action
 * named `then` cannot be reached this way.
 */
import type { MutationObserverOptions } from '@tanstack/query-core';
import { extractErrorMessage } from 'wellcrafted/error';
import { resultMutationOptions, resultQueryOptions } from 'wellcrafted/query';
import { Err, type Ok, type Result, trySync } from 'wellcrafted/result';
import type { ActionUpdate, CallOptions } from './action.js';
import {
	ActionError,
	type NotStarted,
	type Threw,
	type Unreachable,
} from './answer.js';
import { actionBody, isUpload } from './blob.js';
import { actionPath, postAction } from './call.js';
import type { Epicenter } from './epicenter.js';
import type { Runtime } from './installation.js';

export type {
	ActionError,
	NotStarted,
	Threw,
	Unreachable,
} from './answer.js';
export { field } from './field.js';
export { localDay, localTime, timeId } from './time.js';

/** What action `A` takes from a caller. */
export type ActionInput<A> = A extends (input: infer In) => unknown
	? In
	: never;

type ReturnedBy<A> = A extends (input: never) => infer Out
	? Awaited<Out>
	: never;

/** What action `A` returns to a page: what its `run` returned. */
export type ActionOutput<A> = Extract<
	Exclude<ReturnedBy<A>, Err<never>>,
	Ok<unknown>
>['data'];

type ReturnedError<A> = Exclude<
	Extract<ReturnedBy<A>, Err<unknown>>['error'],
	null
>;

/** What a call of action `A` fails with: its own errors and the platform's. */
type Failure<A> = ReturnedError<A> | NotStarted | Threw | Unreachable;

/** An action's input argument, which may be left out when every key is optional. */
export type InputArg<A> =
	Record<string, never> extends ActionInput<A>
		? [input?: ActionInput<A>]
		: [input: ActionInput<A>];

/** `{ onUpdate, signal }`, for an action that sends updates. */
type OptionsArg<A> = [ActionUpdate<A>] extends [never]
	? []
	: [options?: CallOptions<ActionUpdate<A>>];

/**
 * One action as a page calls it: a function of its input, and of
 * `{ onUpdate, signal }` when the action sends updates. Abandoning the call
 * aborts the action's signal and answers Unreachable. An action without
 * updates takes one argument, so helpers like Wellcrafted's
 * `resultMutations` accept it.
 */
export type ActionCall<A> = (
	...args: [...InputArg<A>, ...OptionsArg<A>]
) => Promise<Result<ActionOutput<A>, Failure<A>>>;

/** One action of app `TApp`, named `TName`: its call, and its query and mutation options. */
export type ClientAction<A, TApp, TName> = ActionCall<A> & {
	/** The start of every cached answer of this action, for invalidating them all. */
	key: readonly [TApp, TName];
	/**
	 * Options that observe this action's answer to `input`, keyed
	 * `[app, action, [input]]`. A left-out input is keyed `{}`, as it is sent.
	 */
	query(
		...input: InputArg<A>
	): ReturnType<
		typeof resultQueryOptions<
			ActionOutput<A>,
			Failure<A>,
			ActionOutput<A>,
			ActionOutput<A>,
			readonly [TApp, TName, [ActionInput<A>]]
		>
	>;
	/** Options that run this action with the mutation's variables as its input, keyed `[app, action]`. */
	mutation: MutationObserverOptions<
		ActionOutput<A>,
		Failure<A>,
		ActionInput<A>,
		unknown
	> & { mutationKey: readonly [TApp, TName] };
};

/** The apps of the home `H`, by name. */
export type AppsOf<H> = H extends (runtime: Runtime) => infer Program
	? Program extends Epicenter<infer TApps>
		? TApps
		: never
	: H extends Epicenter<infer TApps>
		? TApps
		: never;

/** The client for the home `H`: each app, then each of its actions, by the name it defines. */
export type Client<H> = {
	readonly [TApp in keyof AppsOf<H>]: {
		readonly [TName in keyof AppsOf<H>[TApp]['actions']]: ClientAction<
			AppsOf<H>[TApp]['actions'][TName],
			TApp,
			TName
		>;
	};
};

/**
 * The URL of the file at `path` in the home, with each name encoded so a
 * space, `#` or `?` stays part of it.
 *
 * ```ts
 * fileUrl(`data/recordings/${id}.mp4`); // <video src>, or fetch
 * ```
 */
export const fileUrl = (path: string) =>
	`/files/${path.split('/').map(encodeURIComponent).join('/')}`;

/**
 * A client for the home whose `epicenter.ts` default export is `H`. `url` is
 * where serve answers, this origin's `/` by default: an action is
 * `POST <url>actions/<app>/<action>`.
 */
export function connect<
	H extends Epicenter | ((runtime: Runtime) => Epicenter),
>({ url = '/' }: { url?: string } = {}): Client<H> {
	const base = url.replace(/\/$/, '');
	return lazyKeys((app) =>
		lazyKeys((action) => {
			const call = async (input?: unknown, options?: CallOptions<unknown>) => {
				const { data: body, error } = trySync({
					try: () => actionBody(input ?? {}),
					catch: (cause) =>
						ActionError.NotStarted({
							message: `The input is not JSON: ${extractErrorMessage(cause)}`,
						}),
				});
				if (error !== null) return Err(error);
				return postAction(`${base}${actionPath(app, action)}`, body, {
					onUpdate: options?.onUpdate,
					signal: options?.signal,
				});
			};
			const key = [app, action] as const;
			return Object.assign(call, {
				key,
				query: (input: unknown = {}) => {
					if (
						input &&
						typeof input === 'object' &&
						Object.values(input).some(isUpload)
					)
						throw new TypeError(
							'Blob and File[] inputs cannot be query keys. Use a direct call or a mutation.',
						);
					return resultQueryOptions({
						queryKey: [...key, [input]],
						queryFn: ({ signal }) => call(input, { signal }),
					});
				},
				mutation: resultMutationOptions({
					mutationKey: key,
					mutationFn: (input: unknown) => call(input),
				}),
			});
		}),
	) as unknown as Client<H>;
}

/**
 * A Proxy whose every string key but `then` is `make(key)`, made once per
 * key so the same name is the same value. Any other name is an action:
 * the page imports its home only as a type, so there is no list to check.
 * `then` is refused so that awaiting the client is never a call.
 */
function lazyKeys<T>(make: (name: string) => T) {
	const made = new Map<string, T>();
	return new Proxy({} as Record<string, T>, {
		get(_target, key) {
			if (typeof key !== 'string' || key === 'then') return undefined;
			if (!made.has(key)) made.set(key, make(key));
			return made.get(key);
		},
	});
}
