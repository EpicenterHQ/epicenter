/** Find the project and its local listener without importing any app code. */
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Ok, type Result } from 'wellcrafted/result';
import { ActionError, type NotStarted } from '../answer.js';
import { readBytes } from '../disk.js';
import { isPlainObject, parseJson } from '../json.js';

export type Home = {
	folder: string;
	port: number;
};

export function isPort(value: unknown): value is number {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= 1 &&
		value <= 65535
	);
}

/** Walk to the nearest epicenter.ts, stopping at this Git root. */
export function findHome(
	start = process.cwd(),
	port = 4747,
): Result<Home, NotStarted> {
	let folder = realpathSync(start);
	for (;;) {
		const file = join(folder, 'package.json');
		const bytes = readBytes(file);
		const found = bytes && parseJson(new TextDecoder().decode(bytes));
		// Walking past a broken one could reach an outer home and act on it.
		if (bytes && found === undefined)
			return ActionError.NotStarted({
				message: `${file} is not JSON, so discovery stopped before reaching a parent home`,
			});
		if (isPlainObject(found) && Object.hasOwn(found, 'epicenter'))
			return ActionError.NotStarted({
				message: `${file}: remove the "epicenter" key. Use epicenter.ts and pass --port <number> before each command to keep a custom port.`,
			});
		const entry = join(folder, 'epicenter.ts');
		const info = statSync(entry, { throwIfNoEntry: false });
		if (info) {
			if (!info.isFile())
				return ActionError.NotStarted({ message: `${entry} must be a file` });
			return Ok({ folder, port });
		}
		const parent = dirname(folder);
		if (parent === folder || existsSync(join(folder, '.git')))
			return ActionError.NotStarted({
				message:
					'No epicenter.ts in this project. Run the command from your Epicenter folder.',
			});
		folder = parent;
	}
}
