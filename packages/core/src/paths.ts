import { join, resolve } from 'node:path';

import { appName } from './name.js';

export function privateRoot(home: string) {
	return resolve(home, '.epicenter');
}

/** Where build writes an app's compiled interface and serve reads it. */
export function builtUi(home: string, app: string) {
	return join(privateRoot(home), 'build', appName(app));
}

export function runDirectory(home: string) {
	return join(privateRoot(home), 'run');
}

/** Local-only Unix domain socket for `epicenter serve restart`. */
export function serveSocket(home: string) {
	return join(runDirectory(home), 'serve.sock');
}
