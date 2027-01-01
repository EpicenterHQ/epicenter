/**
 * Answer one call in serve: find `action` of `namespace` in the program, check
 * `input` against its schema, run it, and answer what it did. The route, MCP
 * and every caller through them share this one call, so a UI, an agent and
 * the command get the same input check and answer shape.
 *
 * A call that cannot begin is `NotStarted`. A run answers its own Result as
 * JSON, or `Threw` when it throws, returns what JSON cannot carry, or returns
 * an error named `NotStarted`, `Threw` or `Unreachable`. Only Epicenter says
 * whether a call began. Every call ends in one answer.
 *
 * When a call ends, serve logs one record with the namespace, the action, how
 * long it took, and the error whole if it failed. It never holds the input
 * or the result, which can hold personal data, so an error carries neither.
 */

import { Value } from 'typebox/value';
import { messageOf } from 'wellcrafted/error';
import { createLogger } from 'wellcrafted/logger';
import { Err, Ok, tryAsync, trySync } from 'wellcrafted/result';

import type { CallOptions } from '../action.js';
import {
	ActionError,
	type Answer,
	isResult,
	PLATFORM_NAMES,
} from '../answer.js';
import {
	DEFAULT_UPLOAD_BYTES,
	isUploadField,
	type ObjectSchema,
	whyNot,
} from '../field.js';
import { isPlainObject } from '../json.js';
import { stderrJsonLines } from './output.js';
import type { Program, RegisteredAction } from './program.js';
import { readInput } from './upload.js';

/** Where serve writes one record for each call, when it ends. */
const runLog = createLogger('epicenter/run', stderrJsonLines);

export async function callAction(
	program: Program,
	call:
		| { namespace: string; action: string; input: unknown }
		| { target: RegisteredAction; input: unknown },
	options: CallOptions<unknown> = {},
): Promise<Answer> {
	const [namespace, action] =
		'target' in call ? call.target.key : [call.namespace, call.action];
	let { input } = call;
	const started = performance.now();
	const { data: returned, error: threw } = await tryAsync({
		try: findAndRun,
		catch: (cause) => ActionError.Threw({ message: messageOf(cause) }),
	});
	const answer = threw === null ? returned : Err(threw);
	// The logger catches a sink that throws, so the record cannot change the answer.
	runLog.info('action call ended', {
		namespace,
		action,
		durationMs: Math.round(performance.now() - started),
		error: answer.error,
	});
	return answer;

	async function findAndRun(): Promise<Answer> {
		if (program.problem)
			return ActionError.NotStarted({
				message: `${program.problem}\nFix it, then run: epicenter serve restart`,
			});
		// Only HTTP still has a name to resolve. Both registration tables have null prototypes.
		const target =
			'target' in call ? call.target : program.actions[namespace]?.[action];
		if (!target) {
			const found = program.actions[namespace];
			if (!found)
				return ActionError.NotStarted({
					message: `There is no action namespace "${namespace}"`,
					next: 'epicenter',
				});
			const names = Object.keys(found);
			return ActionError.NotStarted({
				message: `${namespace} has no action ${JSON.stringify(action)}; ${names.length ? `its actions: ${names.join(', ')}` : 'it has none'}`,
				next: `epicenter ${namespace}`,
			});
		}
		const { run, input: schema } = target;
		if (input instanceof Request) {
			const { data: uploaded, error: uploadError } = await readInput(
				input,
				schema,
				options.signal,
			);
			if (uploadError !== null)
				return ActionError.NotStarted({ message: uploadError });
			if (options.signal?.aborted)
				return ActionError.NotStarted({ message: 'Upload cancelled' });
			input = uploaded;
		}
		const { data: prepared, error: inputError } = prepareInput(target, input);
		if (inputError !== null)
			return ActionError.NotStarted({
				message: inputError,
				next: `epicenter ${namespace}`,
			});
		return returnedAnswer(action, await run(prepared, options));
	}
}

/** JSON Schema checks structure. Only multipart can supply actual files over HTTP. */
export function prepareInput(
	{ check, input: schema }: RegisteredAction,
	input: unknown,
) {
	if (!isPlainObject(input)) return Err('The input is not one JSON object');
	for (const [key, field] of Object.entries(schema.properties)) {
		if (!isUploadField(field) || !Object.hasOwn(input, key)) continue;
		const value = input[key];
		let size = 0;
		if (field.type === 'array') {
			if (!Array.isArray(value) || !value.every((item) => item instanceof File))
				return Err(
					`${key} must contain files sent as multipart or with --file`,
				);
			for (const file of value) size += file.size;
		} else {
			if (!(value instanceof Blob))
				return Err(`${key} must be a file sent as multipart or with --file`);
			size = value.size;
		}
		if (size > (field['x-maxBytes'] ?? DEFAULT_UPLOAD_BYTES))
			return Err(`${key} exceeds the file size limit`);
	}
	const problem = inputProblem(check, schema, input);
	return problem === undefined ? Ok(input) : Err(problem);
}

/**
 * What `run` returned, as the answer every surface sends: JSON's own copy,
 * so undefined is null. A value that is not a Result, a name only Epicenter
 * answers, or data JSON cannot carry, such as a cycle or a BigInt, is Threw.
 */
function returnedAnswer(action: string, returned: unknown): Answer {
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
				message: `The action "${action}" returned what JSON cannot carry: ${messageOf(cause)}`,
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
function inputProblem(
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
