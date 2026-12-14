import { join } from 'node:path';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { readBytes } from './disk.js';
import { parseJson } from './json.js';
import { epicenterPaths } from './paths.js';

/** A checkout opts into running the home's shared jobs on this computer. */
export type Installation = { runSharedJobs: boolean };

const settings = Type.Object(
	{ runSharedJobs: Type.Optional(Type.Boolean()) },
	{ additionalProperties: false },
);

export type Runtime = {
	/** This process may run shared schedules and provide host-only resources. */
	hosting: boolean;
};

/** Read once at startup. A fresh clone needs no file and runs no shared jobs. */
export function readInstallation(home: string): Installation {
	return localInstallation(home) ?? { runSharedJobs: false };
}

export function localInstallation(home: string): Installation | undefined {
	const path = join(epicenterPaths(home).root, 'installation.json');
	const bytes = readBytes(path);
	if (bytes === undefined) return undefined;
	const value = parseJson(new TextDecoder().decode(bytes));
	if (value === undefined) throw new Error(`${path} must contain valid JSON`);
	if (!Value.Check(settings, value)) {
		throw new Error(
			`${path} expects an object with only an optional boolean runSharedJobs`,
		);
	}
	return { runSharedJobs: value.runSharedJobs === true };
}
