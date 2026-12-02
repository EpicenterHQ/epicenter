import { Value } from 'typebox/value';
import { extractErrorMessage } from 'wellcrafted/error';
import { Err, tryAsync, trySync } from 'wellcrafted/result';
import type { Action, CallOptions } from './action.ts';
import {
	ActionError,
	type Answer,
	isResult,
	PLATFORM_NAMES,
} from './answer.ts';
import { type ObjectSchema, whyNot } from './field.ts';
import { isPlainObject } from './json.ts';

/**
 * Check an action's input and run it. An absent key stays absent, and an
 * action's `run` writes its own default.
 *
 * A call that cannot begin is `NotStarted`. A run answers its own Result as
 * JSON, or `Threw` when it throws, returns what JSON cannot carry, or returns
 * an error named `NotStarted`, `Threw` or `Unreachable`. Only Epicenter says
 * whether a call began. Every call ends in one answer.
 */
export async function runAction(
	found: {
		action: Action;
		check: { Check(value: unknown): boolean };
		/** The registered action name to use in error messages, when there is one. */
		name?: string;
		next?: string;
	},
	input: unknown,
	options?: CallOptions<unknown>,
): Promise<Answer> {
	const { action, check, name, next } = found;
	const problem = inputProblem(check, action.input, input);
	if (problem !== undefined)
		return ActionError.NotStarted({ message: problem, next });
	// A throw while running or while reading what the run returned, such as a
	// getter on its error, means it ran and broke.
	const ran = await tryAsync({
		try: async () =>
			answerOf(name ?? action.description, await action(input, options)),
		catch: (cause) =>
			ActionError.Threw({ message: extractErrorMessage(cause) }),
	});
	return ran.error === null ? ran.data : ran;
}

/**
 * What `run` returned, as the answer every surface sends: JSON's own copy,
 * so undefined is null. A value that is not a Result, a name only Epicenter
 * answers, or data JSON cannot carry, such as a cycle or a BigInt, is Threw.
 */
function answerOf(action: string, returned: unknown): Answer {
	if (!isResult(returned))
		return ActionError.Threw({
			message: `The action "${action}" must return Ok(data) or Err(error)`,
		});
	const { data, error } = returned;
	if (error && PLATFORM_NAMES.includes(error.name))
		return ActionError.Threw({
			message: `The action "${action}" returned ${error.name}, a name only Epicenter answers`,
		});
	const { data: copy, error: notJson } = trySync({
		try: () =>
			JSON.parse(JSON.stringify({ data: data ?? null, error })) as Answer,
		catch: (cause) =>
			ActionError.Threw({
				message: `The action "${action}" returned what JSON cannot carry: ${extractErrorMessage(cause)}`,
			}),
	});
	return notJson === null ? copy : Err(notJson);
}

/**
 * Why `value` is not an input `schema` takes, in words a caller reads, or
 * undefined when it is one. `check` is `schema` as serve compiled it at
 * load, so no check here can throw: each field's own check, run only to
 * name the one at fault, is part of a schema that compiled. A key the
 * action does not take is refused, naming the keys it does.
 */
export function inputProblem(
	check: { Check(value: unknown): boolean },
	schema: ObjectSchema,
	value: unknown,
) {
	if (check.Check(value)) return undefined;
	if (!isPlainObject(value)) return 'The input is not one JSON object';
	const keys = Object.keys(schema.properties);
	const unknown = Object.keys(value).find((key) => !keys.includes(key));
	if (unknown !== undefined)
		return `${JSON.stringify(unknown)} is not a key this action takes; ${keys.length ? `it takes ${keys.join(', ')}` : 'it takes none'}`;
	for (const [key, field] of Object.entries(schema.properties)) {
		if (!Object.hasOwn(value, key)) {
			if (schema.required.includes(key)) return `${key} is needed`;
		} else if (!Value.Check(field, value[key]))
			return whyNot(key, field, value[key]);
	}
	return 'The input does not fit';
}
