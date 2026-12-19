import type { QueryClient } from '@tanstack/query-core';
import { resultMutationOptions } from 'wellcrafted/query';
import type { PublicError } from '../src/answer.js';
import { actionPath, postAction } from '../src/call.js';
import type { ConsoleAction } from './discovery.js';

export function failureTitle(error: PublicError, readOnly = false) {
	switch (error.name) {
		case 'NotStarted':
			return 'Did not start';
		case 'Unreachable':
			return readOnly ? 'Read interrupted' : 'Outcome unknown';
		case 'Threw':
			return 'Started, then failed';
		default:
			return `Failed · ${error.name}`;
	}
}

// A tab keeps one last answer. Remember only the names of uncertain actions
// so looking up a record with a different action cannot unlock a repeat.
export function execution(
	client: QueryClient,
	unchecked: Set<string>,
	progress: (value: unknown) => void,
) {
	const options = resultMutationOptions({
		mutationKey: ['console'],
		retry: false,
		mutationFn: (request: Submission) => request.send(progress),
		onError(error, request) {
			if (
				!request.action.readOnly &&
				(error.name === 'Unreachable' || error.name === 'Threw')
			)
				unchecked.add(request.action.identity);
		},
		onSettled() {
			progress(undefined);
		},
	});

	function submit(
		action: ConsoleAction,
		body: string | FormData,
		mutate: (request: Submission) => void,
	) {
		// The cache marks a mutation pending synchronously. Svelte receives the
		// notification later, so a disabled button alone can miss a double click.
		if (client.isMutating() || unchecked.has(action.identity)) return;
		mutate(new Submission(action, body));
	}
	return { options, submit };
}

export class Submission {
	readonly controller = new AbortController();
	#body: string | FormData | undefined;

	constructor(
		readonly action: ConsoleAction,
		body: string | FormData,
	) {
		this.#body = body;
	}

	send(onUpdate: (value: unknown) => void) {
		const body = this.#body;
		if (body === undefined) throw new Error('Already submitted');
		// The last result must not retain form values or uploaded files.
		this.#body = undefined;
		return postAction(actionPath(this.action.app, this.action.name), body, {
			signal: this.controller.signal,
			onUpdate,
		});
	}
}
