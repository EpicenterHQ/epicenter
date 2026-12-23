/**
 * The HTTP boundary of `epicenter serve`: security guards, route dispatch,
 * compression, and default CSP sandboxing — one function, one exit.
 *
 * Serve has no sign-in: it listens only on 127.0.0.1, and another device
 * reaches it only through a proxy the owner runs on this computer, such as
 * `tailscale serve`. Every request passes three guards first:
 *
 * - A request Tailscale Funnel delivered is refused.
 * - Its `Host` must be a loopback name, an IP literal or a `*.ts.net` name.
 * - An `Origin`, when there is one, must match that same host.
 *
 * A request from the command also names its home, and serve refuses one for
 * another home with 409.
 */

import { isIP } from 'node:net';

import { HOME_HEADER, type Restart } from '../call.js';
import { listingOf, type ListSchedules, serveActions } from './actions.js';
import { serveApps } from './apps.js';
import { gzipped } from './compression.js';
import { showFile } from './files.js';
import type { Home } from './home.js';
import { createMcp } from './mcp.js';
import type { Program } from './program.js';

const forbidden = () => new Response('Forbidden', { status: 403 });
const notFound = () => new Response('Not found', { status: 404 });
const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

/** Whether a `Host` header names this computer or the tailnet. */
function isAllowedHost(host: string | null) {
	const hostname = URL.parse(`http://${host}`)?.hostname.toLowerCase();
	if (!hostname) return false;
	return (
		hostname === 'localhost' ||
		hostname.endsWith('.localhost') ||
		hostname.endsWith('.ts.net') ||
		isIP(hostname.replace(/^\[|\]$/g, '')) !== 0
	);
}

/** The guards' refusal of `request`, or undefined when it may pass. */
function guard(request: Request, home: Home) {
	const { headers } = request;
	if (headers.has('tailscale-funnel-request')) return forbidden();
	const host = headers.get('host');
	if (!isAllowedHost(host)) return forbidden();
	const origin = headers.get('origin');
	if (
		origin !== null &&
		URL.parse(origin)?.host.toLowerCase() !== host?.toLowerCase()
	)
		return forbidden();
	const meant = headers.get(HOME_HEADER);
	if (meant !== null && meant !== encodeURIComponent(home.folder))
		return new Response('This call is for another home', { status: 409 });
	return undefined;
}

/**
 * `response` with `sandbox` unless it names its own policy, as a UI page and
 * a file do. A route added later is then powerless by default, not trusted.
 */
export function sandboxed(response: Response) {
	if (!response.headers.has('content-security-policy'))
		response.headers.set('content-security-policy', 'sandbox');
	return response;
}

/** Build the handlers once per program. */
function createRoute(
	program: Program,
	folder: string,
	startedAt: string,
	listSchedules?: ListSchedules,
) {
	const listing = listingOf(program, startedAt);
	const mcp = createMcp(program, listing.version);
	const actions = serveActions({ program, listing, listSchedules });
	const apps = serveApps({ program, folder });

	return async (request: Request, url: URL) => {
		const { pathname } = url;
		if (pathname === '/mcp') {
			if (request.method === 'POST') return mcp(request);
			return methodNotAllowed('POST');
		}
		if (pathname.startsWith('/actions/')) return actions(request, url);
		// Keep diagnostics and the separate restart route available for recovery.
		if (program.problem !== undefined) return notFound();
		const redirect = program.redirects?.[pathname];
		if (redirect !== undefined) {
			if (request.method !== 'GET' && request.method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			return new Response(null, {
				status: 302,
				headers: { location: redirect },
			});
		}
		if (pathname.startsWith('/apps/')) return apps(request, url);
		if (pathname === '/files' || pathname.startsWith('/files/')) {
			if (request.method !== 'GET' && request.method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			return (await showFile(folder, pathname)) ?? notFound();
		}
		return notFound();
	};
}

/**
 * Serve's answer to every request: the guards, then the routes for
 * `program` once it has loaded. A request that arrives while serve loads
 * waits for it, except one to `restart`, which is how a serve whose import
 * hangs or failed is told to try again. The listing's `startedAt` is when
 * this was made, once for each process image.
 */
export function createHandler(
	home: Home,
	program: Promise<Program> | Program,
	{
		listSchedules,
		restart,
	}: {
		listSchedules?: ListSchedules;
		/** Answers `POST /serve/restart`; without it there is no such route. */
		restart?: (request: Request) => Promise<Restart>;
	} = {},
) {
	const startedAt = new Date().toISOString();
	const route = Promise.resolve(program).then((loaded) =>
		createRoute(loaded, home.folder, startedAt, listSchedules),
	);
	return async (request: Request) => {
		const refused = guard(request, home);
		if (refused) return sandboxed(refused);
		const url = new URL(request.url);
		if (restart && url.pathname === '/serve/restart')
			return sandboxed(
				request.method === 'POST'
					? Response.json(await restart(request), {
							headers: { 'cache-control': 'no-store' },
						})
					: methodNotAllowed('POST'),
			);
		const respond = await route;
		return sandboxed(gzipped(request, url, await respond(request, url)));
	};
}
