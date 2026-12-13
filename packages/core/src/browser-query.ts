import type { MutationObserverOptions } from '@tanstack/query-core';
import { resultMutationOptions, resultQueryOptions } from 'wellcrafted/query';
import type { Result } from 'wellcrafted/result';
import type { CallOptions } from './action.js';
import { isUpload } from './blob.js';

// An optional argument can be omitted, but its stored input is always an object.
type Input<I> = Exclude<I, undefined>;
type Key = readonly [string, string];
export type InputArgs<I> =
	Record<string, never> extends I ? [input?: I] : [input: I];

/** Observe an action by its address and input. TanStack owns the read's signal. */
export function query<I, D, E, K extends Key>(
	action: {
		readonly key: K;
		(input: I, options: { signal: AbortSignal }): Promise<Result<D, E>>;
	},
	...args: InputArgs<NoInfer<I>>
) {
	const input = (args[0] ?? {}) as Input<I>;
	if (input && typeof input === 'object' && Object.values(input).some(isUpload))
		throw new TypeError(
			'Blob and File[] inputs cannot be query keys. Use a direct call or a mutation.',
		);
	return resultQueryOptions({
		queryKey: [...action.key, [input] as [Input<I>]] as const,
		queryFn: ({ signal }) => action(input, { signal }),
	});
}

/** Bind the listener to this mutation. Variables stay identical to the action input. */
export function mutation<I, D, E, K extends Key, U = never>(
	action: {
		readonly key: K;
		(input: I, options?: CallOptions<U>): Promise<Result<D, E>>;
	},
	options?: [NoInfer<U>] extends [never]
		? { signal?: AbortSignal; onUpdate?: never }
		: CallOptions<NoInfer<U>>,
): MutationObserverOptions<D, E, Input<I>> & { mutationKey: K } {
	return {
		...resultMutationOptions({
			mutationKey: action.key,
			mutationFn: (input: Input<I>) => action(input, options),
		}),
		mutationKey: action.key,
	};
}
