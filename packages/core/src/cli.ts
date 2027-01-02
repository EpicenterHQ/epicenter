import { parseArgs } from 'node:util';
import type { TSchema } from 'typebox';
import type { Action } from './action.js';
import type { Result } from 'wellcrafted/result';
import { Check } from 'typebox/value';

function parseInput(flags: string[], fields: Record<string, TSchema>) {
  const [first] = flags;
  if (flags.length === 1 && first !== undefined && !first.startsWith('--')) return JSON.parse(first);
  const options = Object.fromEntries(Object.keys(fields).map(key => [key, { type: 'string' as const }]));
  const { values } = parseArgs({ args: flags, options, strict: true, allowPositionals: false });
  return Object.fromEntries(Object.entries(values).map(([key, value]) => {
    const field = fields[key]!;
    return [key, ('type' in field && field.type === 'string') || 'anyOf' in field ? value : JSON.parse(String(value))];
  }));
}

type Commands = Record<string, Record<string, Action<any, Result<unknown, { message: string }>>>>;

export async function runCli(registry: Commands, argv: string[]) {
  const commands = Object.entries(registry).flatMap(([namespace, group]) =>
    Object.entries(group).map(([name, action]) => ({ namespace, name, action })));
  const [group, command, ...flags] = argv;
  const available = commands.filter(({ namespace, name }) =>
    (!group || group === '--help' || namespace === group) &&
    (!command || command === '--help' || name === command));
  if (!available.length) throw Error('Unknown command. Use --help to list commands.');
  if (!command || argv.includes('--help')) {
    return available.map(({ namespace, name, action }) => {
      const flags = Object.keys(action.input.properties).map(key => {
        const option = '--' + key;
        return action.input.required?.includes(key) ? option : '[' + option + ']';
      });
      return [namespace, name, ...flags].join(' ') + '  ' + action.description;
    }).join('\n');
  }
  const { action } = available[0]!;
  const input = parseInput(flags, action.input.properties);
  if (!Check(action.input, input)) throw Error('Invalid input for ' + group + ' ' + command);
  const result = await action(input);
  if (result.error) throw Error(result.error.message, { cause: result.error });
  return result.data;
}

export async function main(commands: Commands) {
  try {
    const result = await runCli(commands, process.argv.slice(2));
    if (typeof result === 'string') console.log(result);
    else console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
