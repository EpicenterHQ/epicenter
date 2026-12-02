/**
 * A UI's client whose every action also gives TanStack Query options:
 *
 * ```ts
 * import { connectQueries } from '@epicenter/core/query';
 * import type home from '../../../../epicenter.ts';
 *
 * const claude = connectQueries<typeof home>().claude;
 * createQuery(() => claude.chat.query({ id }));        // key ['claude', 'chat', [{ id }]]
 * createMutation(() => claude['set-pinned'].mutation); // key ['claude', 'set-pinned']
 * await claude.transcribe({ audio });                  // still a plain call
 * ```
 *
 * Each action is the same call `connect` gives, plus `key`, `query` and
 * `mutation`. The client already knows each app's and action's name, since
 * it posts to `/actions/<app>/<action>`, so the cache key is built from
 * those names as the action defines them, and a UI never lists its actions
 * again to get one. Whether an action is observed or run is the UI's
 * choice, made where it uses it.
 *
 * The options come from Wellcrafted's `resultQueryOptions` and
 * `resultMutationOptions`: `Ok` resolves with its data and `Err` reaches
 * TanStack's error channel with the action's typed error. This entry needs
 * `@tanstack/query-core`; `@epicenter/core/client` does not.
 */
import type { MutationObserverOptions } from '@tanstack/query-core';
import { resultMutationOptions, resultQueryOptions } from 'wellcrafted/query';
import type {
	ActionCall,
	ActionInput,
	ActionOutput,
	AppsOf,
	InputArg,
} from './client.ts';
import { connectActions } from './connection.ts';
import type { Epicenter } from './epicenter.ts';

/** What a call of action `A` fails with: its own errors and the platform's. */
type Failure<A> = Exclude<Awaited<ReturnType<ActionCall<A>>>['error'], null>;

/** One action of app `TApp`, named `TName`: its call, and its query and mutation options. */
export type QueryAction<A, TApp, TName> = ActionCall<A> & {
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

/** The query client for the home `H`: each app, then each of its actions, by the name it defines. */
export type QueryClientOf<H> = {
	readonly [TApp in keyof AppsOf<H>]: {
		readonly [TName in keyof AppsOf<H>[TApp]['actions']]: QueryAction<
			AppsOf<H>[TApp]['actions'][TName],
			TApp,
			TName
		>;
	};
};

/**
 * A client for the home whose `epicenter.ts` default export is `H`, as
 * `connect` makes it, with query and mutation options on each action.
 */
export function connectQueries<H extends Epicenter>({
	url = '/',
}: {
	url?: string;
} = {}): QueryClientOf<H> {
	return connectActions(url, (app, action, call) => {
		const key = [app, action] as const;
		return Object.assign(call, {
			key,
			query: (input: unknown = {}) =>
				resultQueryOptions({
					queryKey: [...key, [input]],
					queryFn: () => call(input),
				}),
			mutation: resultMutationOptions({
				mutationKey: key,
				mutationFn: (input: unknown) => call(input),
			}),
		});
	}) as unknown as QueryClientOf<H>;
}
