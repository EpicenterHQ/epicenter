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
		/** Local collection stores that may contain unexported edits. */
		stores: join(root, 'data'),
		/** Writes in progress. */
		tmp: join(root, 'tmp'),
		/** Private app state, including sign-ins and pending work. */
		app(name: string) {
			return join(root, 'apps', appName(name));
		},
	} as const;
}

export type EpicenterPaths = ReturnType<typeof epicenterPaths>;

/** Where build writes an app's compiled interface and serve reads it. */
export function builtUi(home: string, app: string) {
	return join(epicenterPaths(home).root, 'ui', appName(app));
}
