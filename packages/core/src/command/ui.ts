/** Serve only the trusted builds for declared mounts. Read on each request so a rebuild needs no restart. */

import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import { builtUi } from '../paths.js';
import { fileCache, resolveStaticFile } from './files.js';
import { holdsRecords, type Program } from './program.js';

const notFound = () => new Response('Not found', { status: 404 });
const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

/** Never grant a root page script access to arbitrary routes such as /files/. */
function uiPolicy(host: string, mount: string, isolated: boolean) {
	const validHost = /^[a-z0-9.-]+(?::\d+)?$/i.test(host);
	return [
		"frame-ancestors 'self'",
		// A Host the guards pass may still hold `;` or `,`, which would add a source.
		validHost
			? `script-src ${host}${mount === '/' ? '/assets/' : mount + '/'}${isolated ? " 'wasm-unsafe-eval'" : ''}`
			: "script-src 'none'",
		...(mount === '/' && validHost
			? [`worker-src ${host}/assets/ ${host}/sw.js`]
			: []),
		"object-src 'none'",
		"base-uri 'none'",
	].join('; ');
}

/**
 * The file `encoded` names in `mount`'s build, under `policy`; 404 when there
 * is none (`resolveStaticFile`), saying how to build it when the mount has no build yet.
 */
async function sendUi(
	mount: string,
	home: string,
	encoded: string,
	host: string,
) {
	const built = builtUi(home, mount);
	const resolved = await resolveStaticFile(built, encoded, {
		allowRoot: (root) => !holdsRecords(built, home, root),
	});
	if (resolved !== undefined) {
		// The trusted build opts in as a unit, including its workers and WASM assets.
		const isolated = await Bun.file(
			join(built, 'cross-origin-isolated'),
		).exists();
		return new Response(Bun.file(resolved.file), {
			headers: {
				'content-security-policy': uiPolicy(host, mount, isolated),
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
		`${mount} has no build yet. Run: epicenter build ${mount}\n`,
		{
			status: 404,
			headers: { 'content-type': 'text/plain; charset=utf-8' },
		},
	);
}

/** Match whole segments, most specific first. Only the root page shares its namespace with fetch. */
export function serveUi({
	program,
	folder,
}: {
	program: Program;
	folder: string;
}) {
	const mounts = Object.keys(program.apps ?? {}).sort(
		(a, b) => b.length - a.length,
	);
	return (request: Request, { pathname, search }: URL) => {
		for (const mount of mounts) {
			const base = mount === '/' ? '/' : mount + '/';
			if (pathname !== mount && !pathname.startsWith(base)) continue;
			if (
				mount === '/' &&
				pathname !== '/' &&
				!pathname.startsWith('/assets/') &&
				!/^\/[^/]+\.[^/]+$/.test(pathname)
			)
				continue;
			if (request.method !== 'GET' && request.method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			if (pathname !== '/' && pathname === mount)
				return new Response(null, {
					status: 308,
					headers: { location: base + search },
				});
			return sendUi(
				mount,
				folder,
				pathname.slice(base.length) || 'index.html',
				request.headers.get('host') ?? '',
			);
		}
		return undefined;
	};
}
