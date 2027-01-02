import { join, resolve } from 'node:path';

import { isName } from './name.js';

export function privateRoot(home: string) {
	return resolve(home, '.epicenter');
}

/** Mounts are canonical URL paths, not filesystem paths. */
export function isMount(path: string) {
	return (
		path === '/' ||
		(path.startsWith('/') && path.slice(1).split('/').every(isName))
	);
}

/** Keep parent and child builds in sibling folders so replacing one never replaces the other. */
export function builtUi(home: string, mount: string) {
	if (!isMount(mount)) throw new Error(`Invalid app mount: ${mount}`);
	return join(
		privateRoot(home),
		'build',
		mount === '/' ? '_root' : mount.slice(1).replaceAll('/', '+'),
	);
}

export function runDirectory(home: string) {
	return join(privateRoot(home), 'run');
}

/** Local-only Unix domain socket for `epicenter serve restart`. */
export function serveSocket(home: string) {
	return join(runDirectory(home), 'serve.sock');
}
