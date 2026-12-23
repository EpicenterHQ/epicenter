/**
 * `/apps/<app>/<file>`: each registered app's built UI, read from
 * `.epicenter/ui/<app>/` on every request so a rebuild shows without a
 * restart.
 *
 * Only registered app UIs can run scripts on serve's origin, and each UI's
 * scripts may come only from its own folder so a file saved elsewhere in the
 * home cannot run as one.
 */

import { lstat, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { isName } from '../name.js';
import { builtUi } from '../paths.js';
import { fileCache } from './files.js';
import { holdsRecords, type Program, within } from './program.js';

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
export const uiPolicy = (host: string, app: string) =>
	[
		"frame-ancestors 'self'",
		// A Host the guards pass may still hold `;` or `,`, which would add a source.
		/^[a-z0-9.-]+(?::\d+)?$/i.test(host)
			? `script-src ${host}/apps/${app}/`
			: "script-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
	].join('; ');

/**
 * Where the built file `encoded` names in the build `built` really is, or
 * undefined when there is none or the build now holds the home `home`'s
 * records. Where the build leads is found once, and that one answer is both
 * checked and read from. The URL parser removes a plain `..`, but decoding
 * turns `..%2F` into one, so the file's links are followed too and it counts
 * only while it stays in that folder: neither a `..` nor a link can make a
 * file elsewhere in the home a trusted page.
 */
async function uiFile(built: string, home: string, encoded: string) {
	try {
		const root = await realpath(built);
		if (holdsRecords(built, home, root)) return undefined;
		const file = await realpath(join(root, decodeURIComponent(encoded)));
		if (!within(root, file) || !(await stat(file)).isFile()) return undefined;
		return file;
	} catch {
		// Malformed, or not there.
		return undefined;
	}
}

/**
 * The file `encoded` names in `app`'s build, under `policy`; 404 when there
 * is none (`uiFile`), saying how to build it when the app has no build yet.
 */
async function sendUi(
	app: string,
	home: string,
	encoded: string,
	policy: string,
) {
	const built = builtUi(home, app);
	const file = await uiFile(built, home, encoded);
	if (file !== undefined)
		return new Response(Bun.file(file), {
			headers: {
				'content-security-policy': policy,
				...fileCache(await Bun.file(file).stat()),
			},
		});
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
			uiPolicy(request.headers.get('host') ?? '', app),
		);
	};
}
