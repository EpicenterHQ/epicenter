/**
 * The HTTP boundary of `epicenter serve`: fail-closed security guards,
 * route dispatch, compression, and default CSP sandboxing — one function,
 * one exit.
 *
 * Serve has no sign-in: it listens only on 127.0.0.1, and another device
 * reaches it only through a reverse proxy the owner runs on this computer.
 * Every request passes three proxy-agnostic guards first:
 *
 * - Its `Host` must be a loopback name, an IP literal, or the declared `origin`.
 * - An `Origin`, when there is one, must match that same host.
 * - A request from the CLI names its home, and serve refuses one for
 *   another home with 409.
 *
 * Built-in routes (`/actions/` and `/apps/`) always match first; anything
 * else falls through to the optional `fetch` handler in `epicenter.ts`,
 * still wrapped in the same outer guard, compression, and default CSP sandbox.
 */

import { isIP } from 'node:net';

import { HOME_HEADER } from '../call.js';
import { listingOf, type ListSchedules, serveActions } from './actions.js';
import { serveApps } from './apps.js';
import { gzipped } from './compression.js';
import type { Home } from './home.js';
import type { Program } from './program.js';

const forbidden = () => new Response('Forbidden', { status: 403 });
const notFound = () => new Response('Not found', { status: 404 });

/** Whether a `Host` header names loopback, an IP literal, or the declared origin. */
function isAllowedHost(host: string | null, originHostname?: string) {
	const hostname = URL.parse(`http://${host}`)?.hostname.toLowerCase();
	if (!hostname) return false;
	return (
		hostname === 'localhost' ||
		hostname.endsWith('.localhost') ||
		(originHostname !== undefined && hostname === originHostname) ||
		isIP(hostname.replace(/^\[|\]$/g, '')) !== 0
	);
}

/** The guards' refusal of `request`, or undefined when it may pass. */
function guard(request: Request, home: Home, originHostname?: string) {
	const { headers } = request;
	const host = headers.get('host');
	if (!isAllowedHost(host, originHostname)) return forbidden();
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
 * a `staticFiles()` response do. Any custom route added in `fetch` is then
 * powerless by default, not trusted.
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
	const actions = serveActions({ program, listing, listSchedules });
	const apps = serveApps({ program, folder });

	return async (request: Request, url: URL) => {
		const { pathname } = url;
		if (pathname.startsWith('/actions/')) return actions(request, url);
		// Keep diagnostics available for recovery when epicenter.ts fails to load.
		if (program.problem !== undefined) return notFound();
		if (pathname.startsWith('/apps/')) return apps(request, url);
		if (program.fetch) return (await program.fetch(request)) ?? notFound();
		return notFound();
	};
}

/**
 * Serve's answer to every request: the fail-closed guards, then the routes
 * for `program` once it has loaded. The listing's `startedAt` is when this
 * was made, once for each process image.
 */
export function createHandler(
	home: Home,
	program: Promise<Program> | Program,
	{ listSchedules }: { listSchedules?: ListSchedules } = {},
) {
	const startedAt = new Date().toISOString();
	const loaded = Promise.resolve(program).then((resolved) => ({
		originHostname: resolved.originHostname,
		respond: createRoute(resolved, home.folder, startedAt, listSchedules),
	}));
	return async (request: Request) => {
		const { originHostname, respond } = await loaded;
		const refused = guard(request, home, originHostname);
		if (refused) return sandboxed(refused);
		const url = new URL(request.url);
		return sandboxed(gzipped(request, await respond(request, url)));
	};
}
