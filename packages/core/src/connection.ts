/**
 * What `connect` and `connectQueries` share: a client whose every app, then
 * every action, is made on first use from the names serve answers to.
 */
import { extractErrorMessage } from 'wellcrafted/error';
import { Err, type Result, trySync } from 'wellcrafted/result';
import type { CallOptions } from './action.ts';
import { ActionError } from './answer.ts';
import { actionPath, postAction } from './call.ts';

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

/** One action as the client calls it: its input, then `{ onUpdate, signal }`. */
export type AnyCall = (
	input?: unknown,
	options?: CallOptions<unknown>,
) => Promise<Result<unknown, unknown>>;

/**
 * Each app, then each action, as `make` turns its names and its call into
 * what the client holds. `url` is where serve answers: an action is
 * `POST <url>actions/<app>/<action>`.
 */
export function connectActions<T>(
	url: string,
	make: (app: string, action: string, call: AnyCall) => T,
) {
	const base = url.replace(/\/$/, '');
	return lazyKeys((app) =>
		lazyKeys((action) =>
			make(app, action, async (input, options) => {
				const { data: body, error } = trySync({
					try: () => JSON.stringify(input ?? {}),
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
			}),
		),
	);
}
