import { join } from 'node:path';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { readBytes } from './disk.js';
import { parseJson } from './json.js';

/** A checkout opts into running the home's shared jobs on this computer. */
export type Installation = { runSharedJobs: boolean };

const settings = Type.Object(
	{ runSharedJobs: Type.Optional(Type.Boolean()) },
	{ additionalProperties: false },
);

/** Read once at startup. A fresh clone needs no file and runs no shared jobs. */
export function readInstallation(home: string): Installation {
	const path = join(home, '.epicenter/installation.json');
	const bytes = readBytes(path);
	if (bytes === undefined) return { runSharedJobs: false };
	const value = parseJson(new TextDecoder().decode(bytes));
	if (value === undefined) throw new Error(`${path} must contain valid JSON`);
	if (!Value.Check(settings, value)) {
		throw new Error(
			`${path} expects an object with only an optional boolean runSharedJobs`,
		);
	}
	return { runSharedJobs: value.runSharedJobs === true };
}
