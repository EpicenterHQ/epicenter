/**
 * The runner: find an action by name, check its input, run it, and answer
 * the `{ data, error }` every caller gets. It wraps `runAction` from
 * `@epicenter/app/action`, so a call here answers as `epicenter serve`
 * answers. TypeBox's `Compile` falls back to a check without `eval`, so the
 * input checks work under the page's content security policy.
 *
 * Screens call actions through `perform` from `getActions()`, which the main
 * window's layout sets: it runs the action and shows feedback.
 *
 * A call from outside the window, the `whispering` command, comes through
 * `call` as one line of JSON and leaves as lines of JSON, the frames
 * `epicenter serve` sends:
 *
 * ```txt
 * in    {"action":"transcribe-file","input":{"path":"/Users/me/talk.m4a"}}
 * out   {"update":...}                       zero or more
 * out   {"answer":{"data":...,"error":null}}  once, last
 * ```
 */
import {
	type Action,
	ActionError,
	type Answer,
	type CallOptions,
	Ok,
	runAction,
} from '@epicenter/app/action';
import { createContext } from 'svelte';
import type { TSchema } from 'typebox';
import { Compile } from 'typebox/compile';
import type { ActionName } from './actions';

/** One action as the palette and `whispering actions` list it. */
export type Listed<TName extends string = string> = {
	name: TName;
	description: string;
	input: Action['input'];
};

/**
 * The word that lists the actions from outside. It is the command's, not
 * an action: the palette already is the list inside the window.
 */
const LISTING = 'actions';

/** What `whispering actions` prints: each action, and the keys its input takes. */
function listingText(listing: Listed[]) {
	const width = Math.max(0, ...listing.map(({ name }) => name.length));
	return [
		...listing.map(({ name, description, input }) => {
			const keys = Object.keys(input.properties)
				.map((key) => (input.required.includes(key) ? key : `${key}?`))
				.join(', ');
			return `${name.padEnd(width)}  ${keys ? `${description} (${keys})` : description}`;
		}),
		'',
		`Run: whispering <action> '{"key":"value"}'`,
	].join('\n');
}

/**
 * Compile each action's input check once, and answer a runner over them
 * and the listing. An action whose input does not compile throws here, as
 * the window opens: that is a bug in `actions.ts`, not a call that failed.
 */
export function createRun<TName extends string>(
	actions: Record<TName, Action>,
) {
	const entries = Object.entries<Action>(actions);
	const found = new Map(
		entries.map(([name, action]) => [
			name,
			{ action, check: Compile(action.input as TSchema), name },
		]),
	);
	const names = [...found.keys()];
	/** Every action, by name, with its description and its input as JSON Schema. */
	const listing = entries.map(
		([name, { description, input }]): Listed<TName> => ({
			name: name as TName,
			description,
			input,
		}),
	);
	/**
	 * Run the action `name` with `input`. An unknown name answers
	 * `NotStarted`, naming the actions there are.
	 */
	function run(
		name: string,
		input: unknown = {},
		options?: CallOptions<unknown>,
	): Promise<Answer> {
		const action = found.get(name);
		if (!action)
			return Promise.resolve(
				ActionError.NotStarted({
					message: `Whispering has no action "${name}"; it has ${names.join(', ')}`,
					next: `whispering ${LISTING}`,
				}),
			);
		return runAction(action, input, options);
	}
	return {
		listing,
		run,
		/**
		 * Answer a call from outside the window. `request` is one line,
		 * `{"action": name, "input": {...}}`, with `input` left out for none.
		 * Each update goes to `update` as a line, `{"update": value}`, and the
		 * line this resolves to is the answer, `{"answer": {data, error}}`.
		 *
		 * A line that is not that shape answers `NotStarted`, as an unknown
		 * name does, and the name `actions` answers the list as text. It
		 * never rejects, and it tells a person nothing: the caller reads the
		 * answer.
		 */
		async call(
			request: string,
			{ update, signal }: { update(line: string): void; signal: AbortSignal },
		): Promise<string> {
			const answered = async (): Promise<Answer> => {
				let asked: unknown;
				try {
					asked = JSON.parse(request);
				} catch {
					// Not JSON is not a call, as a line of another shape is not.
				}
				const { action, input } = (asked ?? {}) as Record<string, unknown>;
				if (typeof action !== 'string')
					return ActionError.NotStarted({
						message:
							'A call is one line of JSON like {"action":"copy-latest","input":{}}',
						next: `whispering ${LISTING}`,
					});
				if (action === LISTING) return Ok(listingText(listing));
				return run(action, input, {
					onUpdate: (value) =>
						update(JSON.stringify({ update: value ?? null })),
					signal,
				});
			};
			return JSON.stringify({ answer: await answered() });
		},
	};
}

/** What screens call actions through: `perform`, and the listing for the palette. */
export type ActionsView = {
	/**
	 * Run the action `name` with `input` (`{}` when absent). The main window
	 * handles feedback.
	 */
	perform(name: ActionName, input?: unknown): void;
	/** Every action the palette offers. The pill's window offers none. */
	listing: Listed<ActionName>[];
};

/** The actions the screens under a layout call; the main window's layout sets the real ones. */
export const [getActions, setActions] = createContext<ActionsView>();
