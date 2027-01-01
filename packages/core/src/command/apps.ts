/**
 * `/apps/<app>/<file>`: each registered app's built UI, read from
 * `.epicenter/build/<app>/` on every request so a rebuild shows without a
 * restart.
 *
 * Only registered app UIs can run scripts on serve's origin, and each UI's
 * scripts may come only from its own folder so a file saved elsewhere in the
 * home cannot run as one.
 */

import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import { isName } from '../name.js';
import { builtUi } from '../paths.js';
import { fileCache, resolveStaticFile } from './files.js';
import { holdsRecords, type Program } from './program.js';

const notFound = () => new Response('Not found', { status: 404 });
const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

/**
 * A UI page's policy. Another site may not frame it and trick a click. Its
 * scripts, workers included, come only from its own folder's address, so a
 * script saved anywhere else in the home, which `/files/` would send from
 * the same origin, cannot run as the UI. `host` is the request's, which a
 * guard has already checked.
 */
const uiPolicy = (host: string, app: string, isolated: boolean) =>
	[
		"frame-ancestors 'self'",
		// A Host the guards pass may still hold `;` or `,`, which would add a source.
		/^[a-z0-9.-]+(?::\d+)?$/i.test(host)
			? `script-src ${host}/apps/${app}/${isolated ? " 'wasm-unsafe-eval'" : ''}`
			: "script-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
	].join('; ');

/**
 * The file `encoded` names in `app`'s build, under `policy`; 404 when there
 * is none (`resolveStaticFile`), saying how to build it when the app has no build yet.
 */
async function sendUi(
	app: string,
	home: string,
	encoded: string,
	host: string,
) {
	const built = builtUi(home, app);
	const resolved = await resolveStaticFile(built, encoded, {
		allowRoot: (root) => !holdsRecords(built, home, root),
	});
	if (resolved !== undefined) {
		// The trusted build opts in as a unit, including its workers and WASM assets.
		const isolated = await Bun.file(join(built, 'cross-origin-isolated')).exists();
		return new Response(Bun.file(resolved.file), {
			headers: {
				'content-security-policy': uiPolicy(host, app, isolated),
				...(isolated && {
					'cross-origin-opener-policy': 'same-origin',
					'cross-origin-embedder-policy': 'require-corp',
				}),
				...fileCache(resolved.stat),
			},
		});
	}
	const unbuilt = await lstat(built).then(
		() => false,
		() => true,
	);
	if (!unbuilt) return notFound();
	return new Response(
		`${app} has no build yet. Run: epicenter build ${app}\n`,
		{
			status: 404,
			headers: { 'content-type': 'text/plain; charset=utf-8' },
		},
	);
}

/** Each registered app's own built UI under `/apps/<app>/`. */
export function serveApps({
	program,
	folder,
}: {
	program: Program;
	folder: string;
}) {
	return (request: Request, { pathname }: URL) => {
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return methodNotAllowed('GET, HEAD');
		if (!pathname.startsWith('/apps/')) return notFound();
		const [app, path] = pathname.slice('/apps/'.length).split('/', 2);
		// Only an app that names a page is trusted with one, built or not.
		if (
			!isName(app) ||
			!Object.hasOwn(program.apps, app) ||
			program.apps[app]?.ui === undefined
		)
			return notFound();
		// A UI's URLs are relative, so they resolve only under the slash.
		if (path === undefined)
			return new Response(null, {
				status: 308,
				headers: { location: `/apps/${app}/` },
			});
		const file = pathname.slice(`/apps/${app}/`.length) || 'index.html';
		return sendUi(
			app,
			folder,
			file,
			request.headers.get('host') ?? '',
		);
	};
}
