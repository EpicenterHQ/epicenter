import { Check } from 'typebox/value';
import type { Result } from 'wellcrafted/result';

import type { Action } from './action.js';

type Commands = Record<
	string,
	Record<string, Action<any, Result<unknown, { message: string }>>>
>;

export async function runCli(registry: Commands, argv: string[]) {
	const [namespace, name, input] = argv;
	if (!namespace || namespace === '--help')
		return Object.keys(registry).join('\n');
	const group = Object.hasOwn(registry, namespace) && registry[namespace];
	if (!group) throw Error('Unknown namespace. Use --help to list namespaces.');
	if (!name || name === '--help')
		return Object.entries(group)
			.map(([key, action]) => key + '  ' + action.description)
			.join('\n');

	const action = Object.hasOwn(group, name) && group[name];
	if (!action)
		throw Error(
			'Unknown action. Use ' + namespace + ' --help to list actions.',
		);
	const usage = namespace + ' ' + name + ' [JSON object]';
	if (argv.length > 3) throw Error('Expected one JSON object: ' + usage);
	if (input === '--help')
		return [
			usage,
			action.description,
			JSON.stringify(action.input, null, 2),
		].join('\n');

	let value: unknown;
	try {
		value = input === undefined ? {} : JSON.parse(input);
	} catch {
		throw Error('Expected one JSON object: ' + usage);
	}
	if (!Check(action.input, value))
		throw Error('Invalid input. See ' + namespace + ' ' + name + ' --help');
	const result = await action(value);
	if (result.error) throw Error(result.error.message, { cause: result.error });
	return result.data;
}

export async function main(commands: Commands) {
	try {
		const result = await runCli(commands, process.argv.slice(2));
		const output =
			typeof result === 'string' ? result : JSON.stringify(result, null, 2);
		process.stdout.write(output + '\n');
	} catch (error) {
		process.stderr.write(
			(error instanceof Error ? error.message : String(error)) + '\n',
		);
		process.exitCode = 1;
	}
}
