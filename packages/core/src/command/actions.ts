/**
 * `/actions/`: the listing (`GET /actions/`) and streaming action calls
 * (`POST /actions/<namespace>/<action>`).
 *
 * A call's answer is JSON lines: `{"update": value}` for each update the
 * action sends, then `{"answer": {data, error}}`. A call refused before it
 * begins is a 200 with that one line, a `NotStarted`.
 */

import { defineErrors, messageOf } from 'wellcrafted/error';
import { createLogger } from 'wellcrafted/logger';
import { trySync } from 'wellcrafted/result';

import packageJson from '../../package.json' with { type: 'json' };
import type { Answer } from '../answer.js';
import { ActionError } from '../answer.js';
import type { Listing, ScheduleListing } from '../call.js';
import { isName } from '../name.js';
import { stderrJsonLines } from './output.js';
import type { Program } from './program.js';
import { callAction } from './run.js';

const ActionStreamError = defineErrors({
	DroppedLine: ({ cause }: { cause: unknown }) => ({
		message: `Dropped an update that is not JSON: ${messageOf(cause)}`,
	}),
});

const streamLog = createLogger('epicenter/serve', stderrJsonLines);

const JSON_LINES = {
	'content-type': 'application/x-ndjson',
	'cache-control': 'no-store',
};

const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

export type ListSchedules = () => ScheduleListing[] | undefined;

/**
 * A call's response: each update `answering` sends, then its answer, as JSON
 * lines, and always the answer. A call refused before it began is the answer
 * line alone. Updates wait in order for a slow caller, and are dropped once it
 * is gone.
 */
function streamCall(
	answering: (
		onUpdate: (value: unknown) => void,
		signal: AbortSignal,
	) => Promise<Answer>,
	request?: Request,
) {
	const encoder = new TextEncoder();
	const cancelled = new AbortController();
	const signal = request
		? AbortSignal.any([request.signal, cancelled.signal])
		: cancelled.signal;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			if (signal.aborted) return controller.close();
			const send = (line: object) => {
				if (signal.aborted) return;
				// An update that is not JSON is dropped alone; the answer still comes.
				const { data: text, error } = trySync({
					try: () => JSON.stringify(line),
					catch: (cause) => ActionStreamError.DroppedLine({ cause }),
				});
				if (error !== null) {
					streamLog.warn(error);
					return;
				}
				try {
					controller.enqueue(encoder.encode(`${text}\n`));
				} catch {
					cancelled.abort();
				}
			};
			void Promise.resolve()
				.then(() =>
					answering((update) => send({ update: update ?? null }), signal),
				)
				.then((answer) => {
					send({ answer });
					if (!cancelled.signal.aborted) controller.close();
				});
		},
		cancel(reason) {
			cancelled.abort(reason);
		},
	});
	return new Response(body, { headers: JSON_LINES });
}

/** Every namespace and action serve offers, as `GET /actions/` answers it. */
export function listingOf(
	{ actions, apps, problem }: Program,
	startedAt: string,
): Listing {
	return {
		version: packageJson.version,
		startedAt,
		...(problem === undefined ? {} : { problem }),
		apps: Object.keys(apps),
		actions: Object.fromEntries(
			Object.entries(actions).map(([name, group]) => [
				name,
				Object.fromEntries(
					Object.entries(group).map(([action, { description, input }]) => [
						action,
						{ description, input },
					]),
				),
			]),
		),
	};
}

/** The listing and action calls share the same registered actions. */
export function serveActions({
	program,
	listing,
	listSchedules,
}: {
	program: Program;
	listing: Listing;
	listSchedules?: ListSchedules;
}) {
	return (request: Request, { pathname }: URL) => {
		if (pathname === '/actions/') {
			if (request.method !== 'GET' && request.method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			const schedules = listSchedules?.();
			return Response.json(
				schedules?.length ? { ...listing, schedules } : listing,
				{ headers: { 'cache-control': 'no-store' } },
			);
		}
		if (request.method !== 'POST') return methodNotAllowed('POST');
		// A name cannot contain a percent escape. Only file paths are decoded.
		const [namespace, action, extra] = pathname
			.slice('/actions/'.length)
			.split('/', 3);
		if (extra !== undefined || !isName(namespace) || !isName(action))
			return streamCall(async () =>
				ActionError.NotStarted({
					message: `${pathname} is not an action's address: /actions/<namespace>/<action>`,
					next: 'epicenter',
				}),
			);
		return streamCall(
			(onUpdate, signal) =>
				callAction(
					program,
					{ namespace, action, input: request },
					{ onUpdate, signal },
				),
			request,
		);
	};
}
