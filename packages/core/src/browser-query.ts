import type { MutationObserverOptions } from '@tanstack/query-core';
import { resultMutationOptions, resultQueryOptions } from 'wellcrafted/query';
import type { Result } from 'wellcrafted/result';
import type { CallOptions, InputArgs } from './action.js';
import { isUpload } from './blob.js';

// An optional argument can be omitted, but its stored input is always an object.
type Input<I> = Exclude<I, undefined>;
type Addressed = { readonly key: readonly [string, string] };

/** Observe an action by its address and input. TanStack owns the read's signal. */
export function query<I, D, E, A extends Addressed>(
	action: A &
		((input: I, options: { signal: AbortSignal }) => Promise<Result<D, E>>),
	...args: InputArgs<NoInfer<I>>
) {
	const input = (args[0] ?? {}) as Input<I>;
	if (input && typeof input === 'object' && Object.values(input).some(isUpload))
		throw new TypeError(
			'Blob and File[] inputs cannot be query keys. Use a direct call or a mutation.',
		);
	const key: A['key'] = action.key;
	return resultQueryOptions({
		queryKey: [...key, [input] as [Input<I>]] as const,
		queryFn: ({ signal }) => action(input, { signal }),
	});
}

/** Bind the listener to this mutation. Variables stay identical to the action input. */
export function mutation<I, D, E, A extends Addressed, U = never>(
	action: A & ((input: I, options?: CallOptions<U>) => Promise<Result<D, E>>),
	options?: [NoInfer<U>] extends [never]
		? { signal?: AbortSignal; onUpdate?: never }
		: CallOptions<NoInfer<U>>,
): MutationObserverOptions<D, E, Input<I>> & { mutationKey: A['key'] } {
	return {
		...resultMutationOptions({
			mutationKey: action.key,
			mutationFn: (input: Input<I>) => action(input, options),
		}),
		mutationKey: action.key,
	};
}
