/**
 * Answer one call in serve: find `action` of `app` in the program, check
 * `input` against its schema, run it, and answer what it did. The route, MCP
 * and every caller through them share this one call, so a UI, an agent and
 * the command get the same input check and answer shape.
 *
 * When a call ends, serve logs one record with the app, the action, how
 * long it took, and the error's name and message if it failed. It never
 * holds the input or the result, which can hold personal data.
 */

import { createLogger } from 'wellcrafted/logger';
import type { CallOptions } from '../action.ts';
import { ActionError, type Answer } from '../answer.ts';
import { runAction } from '../run.ts';
import { stderrJsonLines } from './output.ts';
import type { Program } from './program.ts';

/** Where serve writes one record for each call, when it ends. */
const runLog = createLogger('epicenter/run', stderrJsonLines);

export async function callAction(
	program: Program,
	{ app, action, input }: { app: string; action: string; input: unknown },
	options: CallOptions<unknown> = {},
): Promise<Answer> {
	const started = performance.now();
	const answer = await findAndRun();
	// The logger catches a sink that throws, so the record cannot change the answer.
	runLog.info('action call ended', {
		app,
		action,
		durationMs: Math.round(performance.now() - started),
		error: answer.error?.name ?? null,
		message: answer.error?.message ?? null,
	});
	return answer;

	function findAndRun(): Answer | Promise<Answer> {
		if (program.problem)
			return ActionError.NotStarted({
				message: `${program.problem}\nFix it, then restart serve.`,
			});
		const found = Object.hasOwn(program.apps, app)
			? program.apps[app]
			: undefined;
		if (!found)
			return ActionError.NotStarted({
				message: `There is no app "${app}"`,
				next: 'epicenter',
			});
		const run = Object.hasOwn(found.actions, action)
			? found.actions[action]
			: undefined;
		// A program from programOf has a compiled check for every action.
		const check = run && program.inputChecks.get(run);
		if (!run || !check) {
			const names = Object.keys(found.actions);
			return ActionError.NotStarted({
				message: `${app} has no action ${JSON.stringify(action)}; ${names.length ? `its actions: ${names.join(', ')}` : 'it has none'}`,
				next: `epicenter ${app}`,
			});
		}
		return runAction(
			{ action: run, check, name: action, next: `epicenter ${app}` },
			input,
			options,
		);
	}
}
