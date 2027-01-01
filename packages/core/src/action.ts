/**
 * An action: one thing a person, an agent or a UI can ask a home to do,
 * with a description and the fields of its input. Every action is written
 * with `defineAction`; the command, MCP and a UI can do nothing an action
 * does not expose. Serve also shows a home's visible files, read only.
 *
 * ```ts
 * const add = defineAction({
 *   description: 'Save a thought, named by the time',
 *   input: { body: field.text() },
 *   run: ({ body }) => notes.create(timeId(), { body }),
 * });
 * ```
 *
 * The second argument carries `update` and `signal`. Annotate the context
 * to infer every caller's `onUpdate` type:
 *
 * ```ts
 * async run({ account }, { update }: ActionContext<{ copied: number }>) {
 *   for (const copied of await copy(account)) update({ copied });
 *   return Ok(null);
 * }
 * ```
 *
 * An update reports and is never the answer: a caller that does not listen
 * loses nothing. An action is also an async function, so a test awaits it
 * directly; a direct call skips the input check serve makes.
 *
 * `signal` aborts when the caller is gone: the UI
 * closed, the command was stopped, or the connection dropped. An action that
 * ignores it runs to the end, so leaving never stops one by itself. One that
 * only reports, such as a stream of changes, returns when it aborts:
 *
 * ```ts
 * async run(_input, { update, signal }: ActionContext<string>) {
 *   const stop = onChange((change) => update(change));
 *   await new Promise((gone) => signal.addEventListener('abort', gone, { once: true }));
 *   stop();
 *   return Ok(null);
 * }
 * ```
 */

import type { Static, TObject, TSchema } from 'typebox';
import type { Result } from 'wellcrafted/result';

import type { PublicError } from './answer.js';
import { type ObjectSchema, objectSchema } from './field.js';

/** Callers can omit input when every field is optional. */
export type InputArgs<I> =
	Record<string, never> extends I ? [input?: I] : [input: I];

/** An action's input as the author writes it: a record of fields. */
export type Input = Record<string, TSchema>;

/**
 * What `run` calls to report while it runs. Serve's listener returns at
 * once, never throws, and drops an update once the caller is gone, so no
 * caller can slow the action, and leaving stops only one that listens to
 * `signal`. A test that passes its own `onUpdate`
 * gets each value as `run` sends it.
 */
export type Update<U> = (value: U) => void;

/** Per invocation. Report progress with update; signal follows the caller. */
export type ActionContext<U = never> = {
	readonly update: Update<U>;
	readonly signal: AbortSignal;
};

/** How a caller listens for updates and signals that it has left. */
export type CallOptions<U> = {
	onUpdate?: [U] extends [never] ? never : Update<U>;
	signal?: AbortSignal;
};

type ActionOptions = {
	/** A repeatable lookup that cannot change data or deliver anything. */
	readonly readOnly?: true;
};

/**
 * An action: a function of its input that carries its description and its
 * input as one JSON Schema object. `U` is what it reports through `update`,
 * `never` for one that only returns.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a bare Action is any action, whatever it takes and reports.
export type Action<In = any, Out = unknown, U = any> = ActionOptions & {
	(
		...args: [...InputArgs<In>, options?: CallOptions<U>]
	): Promise<Awaited<Out>>;
	readonly description: string;
	/**
	 * Every field as one JSON Schema object: `required` lists the keys a
	 * caller must give, `[]` when none is, and other keys are refused.
	 * Serve checks a call with it, and MCP and the listing show it.
	 */
	readonly input: ObjectSchema;
};

/** What the action `A` reports while it runs, `never` when it only returns. */
export type ActionUpdate<A> =
	A extends Action<never, unknown, infer U> ? U : never;

/**
 * What an action may return or report: JSON, so a UI receives the type
 * `run` returned. A property may be `undefined`; it arrives absent, which a
 * UI reads the same way. Nothing else may be: return `null` for nothing.
 */
type Returned =
	| string
	| number
	| boolean
	| null
	| readonly Returned[]
	| { readonly [key: string]: Returned | undefined };

/**
 * What `run` may return as an error: a name, a message and JSON fields, so
 * the error crosses to a caller whole. A `cause` that is an `Error` does not:
 * JSON makes it `{}`, so it stays inside the action.
 */
type ReturnedError = PublicError & {
	readonly [key: string]: Returned | undefined;
};

/** What `run` returns: a Result whose data and error are JSON. */
type RunResult = Result<Returned, ReturnedError>;

/** Every error name `run`'s Result can carry, `never` when it returns none. */
type ErrorName<Out> =
	Awaited<Out> extends infer R
		? R extends { error: { name: infer N } }
			? N
			: never
		: never;

/** The value of `input`, as a caller gives it and `run` receives it. */
type InputOf<I extends Input, T = Static<TObject<I>>> = keyof I extends never
	? Record<string, never>
	: {
			-readonly [K in keyof T]: T[K];
		};

/** An action as the author writes it. */
type ActionDef<
	I extends Input,
	Out extends RunResult | Promise<RunResult>,
	U extends Returned,
> = ActionOptions & {
	/** What the action does, in a sentence a person or an agent reads before calling it. */
	readonly description: string;
	/** Each key the action takes, as a field: `{ word: field.text() }`, omit for none. */
	readonly input?: I;
	/**
	 * Return `Ok(data)` or `Err(error)`; `data` must survive JSON. `signal`
	 * aborts when the caller is gone; an action may ignore it.
	 */
	run(input: InputOf<I>, context: ActionContext<U>): Out;
};

/**
 * Define an action from its fields and its `run`, typing `run`'s input by
 * the fields and every caller's `onUpdate` by `run`'s `update`. Calling the
 * action hands `run` the input as given: an absent field stays absent, and
 * `run` writes its own default.
 */
export function defineAction<
	Out extends RunResult | Promise<RunResult>,
	const I extends Input = Record<never, never>,
	U extends Returned = never,
>(
	def: ActionDef<I, Out, U>,
): string extends ErrorName<Out>
	? // When an error name is any string, every name a UI sees would be
		// `string`. The author gets the sentence in its type error,
		// written inline so TypeScript prints it rather than an alias.
		{
			readonly 'Each error name must be fixed text: make the error with defineErrors, or write its name `as const`': never;
		}
	: Action<InputOf<I>, Out, NoInfer<U>>;
export function defineAction(
	def: ActionDef<Input, RunResult | Promise<RunResult>, Returned>,
): unknown {
	const { description, run, readOnly } = def;
	if (readOnly !== undefined && readOnly !== true)
		throw new TypeError('readOnly must be true or omitted');
	const action = async (given: unknown = {}, options?: CallOptions<unknown>) =>
		run(given as never, {
			update: (value) => {
				options?.onUpdate?.(value);
			},
			signal: options?.signal ?? new AbortController().signal,
		});
	return Object.assign(action, {
		...(readOnly && { readOnly }),
		description,
		input: objectSchema(def.input ?? {}),
	});
}
