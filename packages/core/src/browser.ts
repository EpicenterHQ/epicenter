/**
 * What a page imports: the client that calls a home's actions through serve,
 * with helpers for TanStack Query, and the helpers a page shares
 * with the home. Nothing here loads Bun or Node.
 *
 * ```ts
 * import { connect, mutation, query } from '@epicenter/core/browser';
 * import type home from '../../../../epicenter.ts';
 *
 * const { flights } = connect<typeof home>();
 * createQuery(() => query(flights.idea, { id: 'tokyo-spring' })); // key ['flights', 'idea', [{ id }]]
 * createMutation(() => mutation(flights['set-pinned']));           // key ['flights', 'set-pinned']
 * await flights.daily({}, { onUpdate: (update) => show(update) }); // a plain call
 * ```
 *
 * The home is imported as a type, so the page's bundle carries no server code.
 * Each call posts its input to `/actions/<namespace>/<action>` and resolves to a
 * Result: what the action returned, the action's own error,
 * or one of the platform's: `NotStarted` (it never began), `Threw` (it began
 * and threw) or `Unreachable` (the outcome is unknown). A call never throws:
 * an input JSON cannot carry, such as a BigInt, is `NotStarted`, since
 * nothing was sent. An error does not say what persisted; a page rereads
 * its records to learn that.
 *
 * The client already knows each namespace and action name, since it posts to
 * them, so a cache key is built from those names as the action defines them,
 * and a page never lists its actions again to get one. Whether an action is
 * observed or run is the page's choice, made where it uses it. Each action
 * is a keyed function, so the options come from Wellcrafted's `query` and
 * `mutation`: `Ok` resolves with its data and `Err` reaches TanStack's error
 * channel with the action's typed error.
 *
 * The client is a Proxy, and neither it nor a namespace on it answers `then`, so
 * `await connect()` is the client itself and never a call. A namespace or action
 * named `then` cannot be reached this way.
 */
import { messageOf } from 'wellcrafted/error';
import {
	Err,
	type Result,
	trySync,
	type UnwrapErr,
	type UnwrapOk,
} from 'wellcrafted/result';

import type { ActionUpdate, CallOptions, InputArgs } from './action.js';
import {
	ActionError,
	type NotStarted,
	type Threw,
	type Unreachable,
} from './answer.js';
import { actionBody } from './blob.js';

export type { Listing, ActionListing } from './call.js';
export type { ActionUpdate } from './action.js';
export { mutation, query } from './browser-query.js';

import { actionPath, postAction } from './call.js';
import type { Epicenter } from './epicenter.js';

export type { ActionError, NotStarted, Threw, Unreachable } from './answer.js';
export { field } from './field.js';
export { localDay, localTime, timeId } from './time.js';

/** What action `A` takes from a caller. */
export type ActionInput<A> = A extends (input: infer In) => unknown
	? NonNullable<In>
	: never;

type ReturnedBy<A> = A extends (input: never) => infer Out
	? Extract<Awaited<Out>, Result<unknown, unknown>>
	: never;

/** What a successful call returns to the page. */
export type ActionOutput<A> = UnwrapOk<ReturnedBy<A>>;

/** The action's own errors and those that can occur when calling it through serve. */
type Failure<A> = UnwrapErr<ReturnedBy<A>> | NotStarted | Threw | Unreachable;

/** An action's input argument, which may be left out when every key is optional. */
export type InputArg<A> = InputArgs<ActionInput<A>>;

type CallArgs<A> = [...InputArg<A>, options?: CallOptions<ActionUpdate<A>>];
type Answer<A> = Promise<Result<ActionOutput<A>, Failure<A>>>;

/** The call a page can use without knowing where the action is mounted. */
export type ActionCall<A> = (...args: CallArgs<A>) => Answer<A>;

/** An action at its address. Every call accepts a signal. Only actions that report progress accept a listener. */
export type ClientAction<A, Namespace extends string, Name extends string> = {
	readonly key: readonly [Namespace, Name];
	(...args: CallArgs<A>): Answer<A>;
};

/** Only published action namespaces, independent of UI mounts. */
export type ActionsOf<H> = H extends Epicenter<infer TGroups> ? TGroups : never;

/** The client for the home `H`: each namespace, then each of its actions, by the name it defines. */
export type Client<H> = {
	readonly [TGroup in keyof ActionsOf<H>]: {
		readonly [TName in keyof ActionsOf<H>[TGroup]]: ClientAction<
			ActionsOf<H>[TGroup][TName],
			TGroup & string,
			TName & string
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
 * `POST <url>actions/<namespace>/<action>`.
 */
export function connect<H extends Epicenter>({
	url = '/',
}: {
	url?: string;
} = {}): Client<H> {
	const base = url.replace(/\/$/, '');
	return lazyKeys((namespace) =>
		lazyKeys((action) => {
			const call = async (input?: unknown, options?: CallOptions<unknown>) => {
				const { data: body, error } = trySync({
					try: () => actionBody(input ?? {}),
					catch: (cause) =>
						ActionError.NotStarted({
							message: `The input is not JSON: ${messageOf(cause)}`,
						}),
				});
				if (error !== null) return Err(error);
				return postAction(`${base}${actionPath(namespace, action)}`, body, {
					onUpdate: options?.onUpdate,
					signal: options?.signal,
				});
			};
			const key = Object.freeze([namespace, action] as const);
			return Object.freeze(Object.assign(call, { key }));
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
