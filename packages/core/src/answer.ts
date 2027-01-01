/**
 * An action's answer on every surface, `{ data, error }`, and the failures
 * Epicenter itself answers. Three names belong to the platform and say
 * whether an action ran: `NotStarted` (it never began), `Threw` (it began and
 * threw) and `Unreachable` (the outcome is unknown). The data handles answer
 * `Misfit`, `Exists` and `Missing`. Any other name is the action's own, made
 * with `defineErrors`, so a caller tells one failure from another by name.
 * This module uses only web APIs, so a UI's bundle can carry it.
 */
import {
	defineErrors,
	type InferError,
	type InferErrors,
} from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

import { isPlainObject } from './json.js';

/**
 * What every action error is: a name and a message, plus fields of its own.
 * `next` is a command that helps, on any error; the command prints it as
 * `Run: <next>` below the message.
 */
export type PublicError = { name: string; message: string; next?: string };

/** An action's answer on every surface: what it returned, or the error itself. */
export type Answer = Result<unknown, PublicError>;

/** Only this exact pair is reserved. Larger records may also have data and error fields. */
function hasResultKeys(
	value: unknown,
): value is { data: unknown; error: unknown } {
	return (
		isPlainObject(value) &&
		Object.hasOwn(value, 'data') &&
		Object.hasOwn(value, 'error') &&
		Reflect.ownKeys(value).length === 2
	);
}

export function isResult(value: unknown): value is Answer {
	return hasResultKeys(value) && isValidPair(value);
}

function isValidPair(value: {
	data: unknown;
	error: unknown;
}): value is Answer {
	const { error } = value;
	if (error === null) return value.data !== undefined;
	return (
		value.data === null &&
		isPlainObject(error) &&
		typeof error.name === 'string' &&
		typeof error.message === 'string'
	);
}

export const ActionError = defineErrors({
	/**
	 * A record, or a change to one, does not fit its declared fields. It names
	 * the file and each problem and carries none of the record: the file is
	 * there to read, and a patch repairs the field a problem names.
	 */
	Misfit: ({
		path,
		id,
		problems,
	}: {
		path: string;
		id: string;
		/** Each reason the file or change does not fit, one sentence each, naming the value. */
		problems: string[];
	}) => ({
		message: [
			`${path} does not fit its fields:`,
			...problems.map((problem) => `${path}: ${problem}`),
		].join('\n'),
		path,
		id,
		problems,
	}),
	/** `create` found a record already there. */
	Exists: ({ path }: { path: string }) => ({
		message: `${path} is already there`,
		path,
	}),
	/** There is no record at this path. */
	Missing: ({ path }: { path: string }) => ({
		message: `There is no ${path}`,
		path,
	}),
	/** The action began and threw; `message` is what it threw. */
	Threw: (body: { message: string }) => body,
	/**
	 * The outcome is unknown: the connection dropped after the call was sent,
	 * or the answer never came. Only a caller answers it.
	 */
	Unreachable: (body: { message: string }) => body,
	/**
	 * The action never began, so calling again is safe once what `message`
	 * names is fixed. `next` is a command that helps, when there is one.
	 */
	NotStarted: (body: { message: string; next?: string }) => body,
});
/** The names only Epicenter answers: they say whether an action ran. */
const PLATFORM_NAMES: readonly string[] = [
	'NotStarted',
	'Threw',
	'Unreachable',
] satisfies (keyof typeof ActionError)[];

/** Only a handler can return plain data. A wire answer must already be a Result. */
export function answerFromRun(value: unknown): Answer {
	if (value === undefined)
		return ActionError.Threw({
			message: 'Return null for no value, not undefined',
		});
	if (!hasResultKeys(value)) return Ok(value);
	if (!isValidPair(value))
		return ActionError.Threw({
			message:
				'Expected a valid Result; wrap a data/error record in Ok to return it as data',
		});
	if (value.error && PLATFORM_NAMES.includes(value.error.name))
		return ActionError.Threw({
			message: `The action returned ${value.error.name}, a name only Epicenter answers`,
		});
	return value;
}

export type ActionError = InferErrors<typeof ActionError>;
export type Misfit = InferError<typeof ActionError.Misfit>;
export type Exists = InferError<typeof ActionError.Exists>;
export type Missing = InferError<typeof ActionError.Missing>;
export type NotStarted = InferError<typeof ActionError.NotStarted>;
export type Threw = InferError<typeof ActionError.Threw>;
export type Unreachable = InferError<typeof ActionError.Unreachable>;
