import { query as keyedQuery, mutation } from 'wellcrafted/query';
import { isUpload } from './blob.js';

/**
 * Run an action as a mutation, keyed by its address. This is Wellcrafted's
 * `mutation`: an action is a keyed function, and the listener or signal
 * passed here reaches it after each input.
 */
export { mutation };

/**
 * Observe an action by its address and input. This is Wellcrafted's `query`
 * with an action's two rules: a left-out input is sent as `{}`, so it is
 * cached as `{}` too, and a `Blob` or a list of files is refused because
 * distinct files would share one JSON key. TanStack owns the read's signal.
 */
export const query: typeof keyedQuery = (action, ...args: unknown[]) => {
	const input = args[0] === undefined ? {} : args[0];
	if (input && typeof input === 'object' && Object.values(input).some(isUpload))
		throw new TypeError(
			'Blob and File[] inputs cannot be query keys. Use a direct call or a mutation.',
		);
	return keyedQuery(action, ...([input] as never));
};
