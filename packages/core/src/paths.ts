import { join, resolve } from 'node:path';
import { appName } from './name.js';

/**
 * Resolve absolute paths under a home's private .epicenter directory.
 * Pass import.meta.dir from epicenter.ts. No files are read or created.
 */
export function epicenterPaths(home: string) {
	const root = resolve(home, '.epicenter');
	return {
		/** This installation's private directory. */
		root,
		/** Optional settings for running shared jobs. */
		installation: join(root, 'installation.json'),
		/** Local collection stores that may contain unexported edits. */
		data: join(root, 'data'),
		/** Writes in progress. */
		tmp: join(root, 'tmp'),
		/** Private app state, including sign-ins and pending work. */
		app(name: string) {
			return join(root, 'apps', appName(name));
		},
		/** Compiled interface replaced by epicenter build. */
		ui(name: string) {
			return join(root, 'ui', appName(name));
		},
	} as const;
}

export type EpicenterPaths = ReturnType<typeof epicenterPaths>;
