import type { MutationState, QueryClient } from '@tanstack/query-core';
import { SvelteSet } from 'svelte/reactivity';
import { resultMutationOptions } from 'wellcrafted/query';

import type { PublicError } from '../src/answer.js';
import { actionPath, postAction } from '../src/call.js';
import type { ConsoleAction } from './discovery.js';

// The sidebar and the open form read the same mutation. A submitted action
// keeps its address even when another address shares its retry protection.
export function lastRun(
	call: MutationState<unknown, PublicError, Submission>,
	progress?: unknown,
) {
	const { variables, submittedAt, status, error, data } = call;
	if (!variables || status === 'idle') return;
	const { action, controller } = variables;
	const run = { action, submittedAt };
	if (status === 'pending')
		return {
			...run,
			status,
			title: 'Running',
			progress,
			stop: () => controller.abort(),
		};
	// A successful response can still describe a held or unconfirmed send.
	if (status === 'success')
		return { ...run, status, title: 'Response received', data };
	if (error) {
		const { title, warning } = failure(error, action.readOnly);
		return { ...run, status, title, warning, error };
	}
}
export type Run = NonNullable<ReturnType<typeof lastRun>>;

function failure(error: PublicError, readOnly = false) {
	switch (error.name) {
		case 'NotStarted':
			return { title: 'Did not start' };
		case 'Unreachable':
			return {
				title: readOnly ? 'Read interrupted' : 'Outcome unknown',
				warning: true,
				needsCheck: !readOnly,
			};
		case 'Threw':
			return { title: 'Started, then failed', needsCheck: !readOnly };
		default:
			return { title: `Failed · ${error.name}` };
	}
}

// A tab keeps one last answer. Remember only the names of uncertain actions
// so looking up a record with a different action cannot unlock a repeat.
export function execution(
	client: QueryClient,
	progress: (value: unknown) => void,
) {
	const unchecked = new SvelteSet<string>();
	const options = resultMutationOptions({
		mutationKey: ['console'],
		retry: false,
		mutationFn: (request: Submission) => request.send(progress),
		onError(error, request) {
			if (failure(error, request.action.readOnly).needsCheck)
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
	function reminder(identity: string) {
		if (unchecked.has(identity)) return () => unchecked.delete(identity);
	}

	return { options, submit, reminder };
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
