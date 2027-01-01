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
 *   return null;
 * }
 * ```
 *
 * An update reports and is never the answer: a caller that does not listen
 * loses nothing. An action is also an async function, so a test awaits it
 * directly; a direct call skips the input check serve makes. Both paths
 * wrap ordinary data in Ok, preserve explicit Results and turn throws or
 * rejected promises into Threw. Use Ok(record) to send a Result as data.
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
 *   return null;
 * }
 * ```
 */

import type { Static, TObject, TSchema } from 'typebox';
import { messageOf } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import {
	ActionError,
	hasResultKeys,
	isResult,
	PLATFORM_NAMES,
	type PublicError,
	type Threw,
} from './answer.js';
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

/**
 * An action: a function of its input that carries its description and its
 * input as one JSON Schema object. `U` is what it reports through `update`,
 * `never` for one that only returns.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a bare Action is any action, whatever it takes and reports.
export type Action<In = any, Out = unknown, U = any> = {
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

type RunResult = Result<Returned, ReturnedError>;
type Output = Returned | RunResult;

/** Reserve only the exact two-key Result shape. Extra fields belong to data. */
type Envelope<R> = R extends { data: unknown; error: unknown }
	? Exclude<keyof R, 'data' | 'error'> extends never
		? R
		: never
	: never;

type Data<R> = R extends Envelope<R> ? (R extends Ok<infer T> ? T : never) : R;
type Failure<R> = R extends { error: PublicError; data: null }
	? Envelope<R>['error']
	: never;
type AnswerFor<R> = Result<Data<R>, Failure<R> | Threw>;

// A malformed Result (such as Ok(undefined)) could otherwise match Returned's
// optional JSON fields. Generic functions returning a valid Result still fit.
type Checked<Out> = Out &
	([Exclude<Envelope<Awaited<Out>>, RunResult>] extends [never]
		? unknown
		: RunResult | Promise<RunResult>);

/** The value of `input`, as a caller gives it and `run` receives it. */
type InputOf<I extends Input, T = Static<TObject<I>>> = keyof I extends never
	? Record<string, never>
	: {
			-readonly [K in keyof T]: T[K];
		};

/** An action as the author writes it. */
type ActionDef<
	I extends Input,
	Out extends Output | Promise<Output>,
	U extends Returned,
> = {
	/** What the action does, in a sentence a person or an agent reads before calling it. */
	readonly description: string;
	/** Each key the action takes, as a field: `{ word: field.text() }`, omit for none. */
	readonly input?: I;
	/**
	 * Return JSON data or a Result. Throw for unexpected failures. `signal`
	 * aborts when the caller is gone; an action may ignore it.
	 */
	run(input: InputOf<I>, context: ActionContext<U>): Checked<Out>;
};

/**
 * Define an action from its fields and its `run`, typing `run`'s input by
 * the fields and every caller's `onUpdate` by `run`'s `update`. Calling the
 * action hands `run` the input as given: an absent field stays absent, and
 * `run` writes its own default.
 */
export function defineAction<
	Out extends Output | Promise<Output>,
	const I extends Input = Record<never, never>,
	U extends Returned = never,
>(
	def: ActionDef<I, Out, U>,
): string extends Failure<Awaited<Out>>['name']
	? // When an error name is any string, every name a UI sees would be
		// `string`. The author gets the sentence in its type error,
		// written inline so TypeScript prints it rather than an alias.
		{
			readonly 'Each error name must be fixed text: make the error with defineErrors, or write its name `as const`': never;
		}
	: Action<InputOf<I>, AnswerFor<Awaited<Out>>, NoInfer<U>>;
export function defineAction(
	def: ActionDef<Input, Output | Promise<Output>, Returned>,
): unknown {
	const { description, run } = def;
	const action = async (
		given: unknown = {},
		options?: CallOptions<unknown>,
	) => {
		try {
			const value = await run(given as never, {
				update: (update) => options?.onUpdate?.(update),
				signal: options?.signal ?? new AbortController().signal,
			});
			if (value === undefined)
				return ActionError.Threw({
					message: 'Return null for no value, not undefined',
				});
			if (!hasResultKeys(value)) return Ok(value);
			if (!isResult(value))
				return ActionError.Threw({
					message:
						'Expected a valid Result; wrap a data/error record in Ok to return it as data',
				});
			if (value.error && PLATFORM_NAMES.includes(value.error.name))
				return ActionError.Threw({
					message: `The action returned ${value.error.name}, a name only Epicenter answers`,
				});
			return value;
		} catch (cause) {
			return ActionError.Threw({ message: messageOf(cause) });
		}
	};
	return Object.assign(action, {
		description,
		input: objectSchema(def.input ?? {}),
	});
}
