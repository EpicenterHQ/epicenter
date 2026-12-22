/** Find the project and its local listener without importing any app code. */
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Ok, type Result } from 'wellcrafted/result';

import { ActionError, type NotStarted } from '../answer.js';

export type Home = {
	folder: string;
	port: number;
};

/** Walk to the nearest epicenter.ts, stopping at this Git root. */
export function findHome(
	start = process.cwd(),
	port = 4747,
): Result<Home, NotStarted> {
	let folder = realpathSync(start);
	for (;;) {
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
