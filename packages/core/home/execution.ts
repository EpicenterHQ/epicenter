import type { QueryClient } from '@tanstack/query-core';
import { resultMutationOptions } from 'wellcrafted/query';
import type { PublicError } from '../src/answer.js';
import { actionPath, postAction } from '../src/call.js';

export function failureTitle(error: PublicError) {
	switch (error.name) {
		case 'NotStarted':
			return 'Did not start';
		case 'Unreachable':
			return 'Outcome unknown';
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
			if (error.name === 'Unreachable') unchecked.add(request.identity);
		},
		onSettled() {
			progress(undefined);
		},
	});

	function submit(
		app: string,
		action: string,
		body: string | FormData,
		mutate: (request: Submission) => void,
		identity = `${app}.${action}`,
	) {
		// The cache marks a mutation pending synchronously. Svelte receives the
		// notification later, so a disabled button alone can miss a double click.
		if (client.isMutating() || unchecked.has(identity)) return;
		mutate(new Submission(app, action, body, identity));
	}
	return { options, submit };
}

class Submission {
	readonly controller = new AbortController();
	readonly name: string;
	#body: string | FormData | undefined;

	constructor(
		readonly app: string,
		readonly action: string,
		body: string | FormData,
		readonly identity: string,
	) {
		this.name = `${app}.${action}`;
		this.#body = body;
	}

	send(onUpdate: (value: unknown) => void) {
		const body = this.#body;
		if (body === undefined) throw new Error('Already submitted');
		// The last result must not retain form values or uploaded files.
		this.#body = undefined;
		return postAction(actionPath(this.app, this.action), body, {
			signal: this.controller.signal,
			onUpdate,
		});
	}
}
