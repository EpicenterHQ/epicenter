/**
 * The runner: find an action by name, check its input, run it, and answer
 * the `{ data, error }` every caller gets. It wraps `runAction` from
 * `@epicenter/app/action`, so a call here answers as `epicenter serve`
 * answers. TypeBox's `Compile` falls back to a check without `eval`, so the
 * input checks work under the page's content security policy.
 *
 * Screens call actions through `perform` from `getActions()`, which the main
 * window's layout sets: it runs the action and shows feedback.
 */
import {
	type Action,
	ActionError,
	type Answer,
	type CallOptions,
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
	return {
		/** Every action, by name, with its description and its input as JSON Schema. */
		listing: entries.map(
			([name, { description, input }]): Listed<TName> => ({
				name: name as TName,
				description,
				input,
			}),
		),
		/**
		 * Run the action `name` with `input`. An unknown name answers
		 * `NotStarted`, naming the actions there are.
		 */
		run(
			name: string,
			input: unknown = {},
			options?: CallOptions<unknown>,
		): Promise<Answer> {
			const action = found.get(name);
			if (!action)
				return Promise.resolve(
					ActionError.NotStarted({
						message: `Whispering has no action "${name}"; it has ${names.join(', ')}`,
						next: 'whispering actions',
					}),
				);
			return runAction(action, input, options);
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
