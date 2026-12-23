/**
 * The HTTP contract between serve and its callers, a UI and the command
 * alike: the listing, the header that names a home, and one action call.
 * A call is `POST /actions/<app>/<action>` with JSON or multipart input, answered
 * by JSON lines, `{"update": value}` for each update, then
 * `{"answer": {data, error}}`. A call serve refused before it began is a 200
 * with one line, its `NotStarted` answer.
 *
 * Any other status means serve did not take the call: a 4xx is
 * `NotStarted`, since nothing ran, and anything else is `Unreachable`. A 200
 * proves nothing more: one whose lines are not frames, whose answer is not
 * exactly `{ data, error }`, or whose stream ends with no answer, is
 * `Unreachable` too. This module uses only web APIs, so a UI's bundle can
 * carry it.
 */

import { Err, Ok, type Result, tryAsync } from 'wellcrafted/result';
import type { Action } from './action.js';
import {
	ActionError,
	type Answer,
	isResult,
	type NotStarted,
	type Unreachable,
} from './answer.js';
import type { ObjectSchema } from './field.js';
import { isPlainObject, parseJson } from './json.js';

/**
 * The header a request from the command names its home in: the home's real
 * path, percent-encoded. The command sends it only to 127.0.0.1, so the path
 * never leaves this computer, and serve refuses a request for another home
 * with 409, so a command in a second home on the same port reaches nothing.
 */
export const HOME_HEADER = 'x-epicenter-home';

// Only the home catalog needs presentation hints. A shared action's first
// address identifies it in this program without changing any call address.
export type ConsoleEntry = Pick<Action, 'readOnly'> &
	Pick<
		NonNullable<Action['console']>,
		'title' | 'detail' | 'addressOnly' | 'confirm'
	> & {
		shared?: string;
	};

/** An action as the listing shows it. */
export type ActionListing = {
	name: string;
	description: string;
	input: ObjectSchema;
};

/** An app as the listing shows it. */
export type AppListing = {
	name: string;
	description: string;
	/** True when the app registers a UI served at `/apps/<name>/`. */
	ui?: true;
	actions: ActionListing[];
};

/** A schedule and its next occurrence. */
export type ScheduleListing = {
	name: string;
	action: readonly [string, string];
	cron: string;
	timeZone: string;
	nextRun: string | null;
};

/** Everything serve offers, as `GET /actions/` answers it. */
export type Listing = {
	/** The version of `@epicenter/core` serve runs. */
	version: string;
	/** When this serve started, as ISO-8601. A restart makes it later. */
	startedAt: string;
	apps: AppListing[];
	schedules?: ScheduleListing[];
	/** Why `epicenter.ts` did not load, when it did not; then there are no apps. */
	problem?: string;
};

/**
 * What `POST /serve/restart` answers. Serve restarts only after it has
 * checked that the home's program loads; otherwise it keeps running and
 * says why.
 */
export type Restart =
	| { restarting: true }
	| { restarting: false; problem: string };

/** Where an action is called, from serve's root. */
export const actionPath = (app: string, action: string) =>
	`/actions/${encodeURIComponent(app)}/${encodeURIComponent(action)}`;

/** What a refusal status says, where serve's reason is known. */
const REFUSED: Record<number, string> = {
	403: 'serve refused the request: it came from another host or site',
	409: "The serve on this port is another home's; give this home another port in its package.json",
};

/** Whether a fetch threw because nothing listens at the address. */
export function isRefusedConnection(cause: unknown) {
	const { code } = (cause ?? {}) as { code?: string };
	return (
		code === 'ECONNREFUSED' ||
		code === 'ConnectionRefused' ||
		code === 'ENOENT'
	);
}

/**
 * What a fetch that threw means: nothing listening is `NotStarted`, and any
 * other failure is `Unreachable`, saying `ended`, since the request may have
 * reached serve before the connection dropped.
 */
export function fetchFailed(cause: unknown, ended: string) {
	return isRefusedConnection(cause)
		? ActionError.NotStarted({
				message: 'serve is not running; if it stopped, its output says why',
				next: 'epicenter serve',
			})
		: ActionError.Unreachable({ message: ended });
}

/** A response that is not 200, as the error it means. */
export function statusFailed({ status, statusText }: Response) {
	const message =
		REFUSED[status] ?? `serve answered ${status} ${statusText}`.trim();
	return status >= 400 && status < 500
		? ActionError.NotStarted({ message })
		: ActionError.Unreachable({ message });
}

const invalid = () =>
	ActionError.Unreachable({ message: 'serve sent an invalid answer' });

const CUT =
	'The connection ended before the answer; the action may still be running, or may have finished';

/**
 * Fetch `url` from serve and give the response when it is a 200, or the
 * error a failed fetch or another status means. `ended` says what was lost
 * when the connection dropped.
 */
export async function fetchServe(
	url: string,
	init: RequestInit,
	ended: string,
): Promise<Result<Response, NotStarted | Unreachable>> {
	const { data: response, error } = await tryAsync({
		try: () => fetch(url, init),
		catch: (cause) => fetchFailed(cause, ended),
	});
	if (error !== null) return Err(error);
	if (response.status === 200) return Ok(response);
	void response.body?.cancel().catch(() => undefined);
	if (
		new Headers(init.headers).has('authorization') &&
		[401, 403, 409].includes(response.status)
	)
		return ActionError.NotStarted({
			message:
				response.status === 401
					? 'Profile expired or revoked. Log out of the profile, then sign in again.'
					: 'This profile cannot run that action.',
		});
	return statusFailed(response);
}

/** Tell the UI about a listener's failure without ending the call. */
const report = (cause: unknown) =>
	queueMicrotask(() => {
		throw cause;
	});

/** Hand `value` to `onUpdate`, reporting its failure instead of ending the call. */
function hear(
	onUpdate: ((value: unknown) => unknown) | undefined,
	value: unknown,
) {
	try {
		const heard = onUpdate?.(value);
		if (heard instanceof Promise) heard.catch(report);
	} catch (cause) {
		report(cause);
	}
}

/**
 * Post `body`, an action's input as JSON text or a form, to `url`, hand each update to
 * `onUpdate` in order, and give the answer. A listener that throws is
 * reported and the call goes on. A stream that ends before its answer was
 * cut off, and the action may still be running or may have finished.
 */
export async function postAction(
	url: string,
	body: string | FormData,
	{
		headers,
		redirect,
		onUpdate,
		signal,
	}: {
		headers?: Record<string, string>;
		redirect?: RequestInit['redirect'];
		onUpdate?: (value: unknown) => unknown;
		/** Abandons the call: serve's `signal` for it aborts, and the call answers Unreachable. */
		signal?: AbortSignal;
	} = {},
): Promise<Answer> {
	const cut = () => ActionError.Unreachable({ message: CUT });
	const { data: response, error } = await fetchServe(
		url,
		{
			method: 'POST',
			redirect,
			headers:
				typeof body === 'string'
					? { 'content-type': 'application/json', ...headers }
					: headers,
			body,
			signal,
		},
		CUT,
	);
	if (error !== null) return Err(error);
	if (!response.body) return cut();
	const lines = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let pending = '';
	try {
		for (;;) {
			const { done, value } = await lines.read();
			pending += value ?? '';
			const whole = pending.split('\n');
			// A last line with no newline was cut off partway.
			pending = whole.pop() ?? '';
			for (const text of whole) {
				if (text === '') continue;
				const line = parseJson(text);
				if (!isPlainObject(line)) return invalid();
				if (Object.hasOwn(line, 'answer'))
					return isResult(line.answer) ? line.answer : invalid();
				if (!Object.hasOwn(line, 'update')) return invalid();
				hear(onUpdate, line.update);
			}
			if (done) return cut();
		}
	} catch {
		return cut();
	} finally {
		void lines.cancel().catch(() => undefined);
	}
}
