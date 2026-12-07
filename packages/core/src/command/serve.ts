/**
 * `epicenter serve`: one address for the command, agents and UIs.
 *
 * ```txt
 * POST /                        MCP, one tool per action
 * GET  /actions/                every app, action, description and input schema
 * POST /actions/<app>/<action>  run one action; the body is its input as JSON
 * GET  /apps/                  a launcher: a link to every app's UI, with its icon
 * GET  /apps/<app>/<file>       the app's built UI, from the folder it names as `ui`
 * GET  /files/<path>            a file in the home, or a folder's list
 * ```
 *
 * Serve imports the home's `epicenter.ts` once, when it starts, and answers
 * every request from that one program until it stops (`program.ts`). A call's
 * answer is JSON lines: `{"update": value}` for each update the action
 * sends, then `{"answer": {data, error}}`. A call refused before it begins
 * is a 200 with that one line, a `NotStarted`; any other status means serve
 * did not take the call. An action runs to its end whether or not its
 * caller stays, and serve writes one line to stderr when it ends. Answers and
 * UIs are gzipped for a caller that accepts it; a file is sent byte
 * for byte.
 *
 * Serve has no sign-in: it listens only on 127.0.0.1, and another device
 * reaches it only through a proxy the owner runs on this computer, such as
 * `tailscale serve`. The tailnet is trusted; a website open in the owner's
 * browser is not, so every request passes three guards first:
 *
 * - A request Tailscale Funnel delivered is refused, since its `Host` is a
 *   `*.ts.net` name and would otherwise reach every action from the internet.
 * - Its `Host` must be a loopback name, an IP literal or a `*.ts.net` name,
 *   which a DNS rebinding name is not.
 * - An `Origin`, when there is one, must be that same host, so another site
 *   cannot run an action.
 *
 * Every page shares one origin, so the browser draws one line: a page sent
 * without a sandbox may call every action, and a sandboxed one may call
 * none. Only an app's UI, and the launcher, whose policy allows no script
 * at all, are sent without one. Everything else carries `sandbox`, and a
 * file `/files/` sends runs its scripts on an origin of its own, whose
 * `Origin: null` the guards refuse. A UI's scripts may come only
 * from its own folder, so a file saved in the home cannot run as one.
 *
 * A request from the command also names its home, and serve refuses one for
 * another home with 409.
 */

import { realpathSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { createGzip, constants as zlib } from 'node:zlib';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { createLogger } from 'wellcrafted/logger';
import { Err, trySync } from 'wellcrafted/result';
import packageJson from '../../package.json' with { type: 'json' };
import type { Answer } from '../answer.ts';
import { ActionError } from '../answer.ts';
import { HOME_HEADER, type Listing, type ScheduleListing } from '../call.ts';
import { prepareEpicenter } from '../disk.ts';
import { parseJson } from '../json.ts';
import { isName } from '../name.ts';
import { showFile } from './files.ts';
import type { Home } from './home.ts';
import { lockHome } from './home-lock.ts';
import { createMcp } from './mcp.ts';
import { stderrJsonLines, writeErr } from './output.ts';
import { holdsRecords, loadProgram, type Program, within } from './program.ts';
import { callAction } from './run.ts';
import { startSchedules } from './schedules.ts';

/** Serve listens only here. */
const LOOPBACK = '127.0.0.1';

/** Bun's limit covers every route, so it only stops what no disk would hold. */
const MAX_BODY_BYTES = 2 ** 50;

/** What serve could not do in the background. Nobody awaits it, so it is logged. */
const ServeError = defineErrors({
	DroppedLine: ({ cause }: { cause: unknown }) => ({
		message: `Dropped an update that is not JSON: ${extractErrorMessage(cause)}`,
	}),
	Unanswered: ({ cause }: { cause: unknown }) => ({
		message: `A request threw before its answer: ${extractErrorMessage(cause)}`,
	}),
	Unhandled: ({ cause }: { cause: unknown }) => ({
		message: `A promise nothing awaited rejected: ${extractErrorMessage(cause)}`,
	}),
	Uncaught: ({ cause }: { cause: unknown }) => ({
		message: `An error nothing caught was thrown: ${extractErrorMessage(cause)}`,
	}),
});

const serveLog = createLogger('epicenter/serve', stderrJsonLines);

const JSON_LINES = {
	'content-type': 'application/x-ndjson',
	'cache-control': 'no-store',
};

const forbidden = () => new Response('Forbidden', { status: 403 });
const notFound = () => new Response('Not found', { status: 404 });
const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

/**
 * A call's response: each update `answering` sends, then its answer, as JSON
 * lines, and always the answer. A call refused before it began is the answer
 * line alone. Updates
 * wait in order for a slow caller, and are dropped once it is gone.
 */
function streamCall(
	answering: (
		onUpdate: (value: unknown) => void,
		signal: AbortSignal,
	) => Promise<Answer>,
	request?: Request,
) {
	const encoder = new TextEncoder();
	let listening = true;
	// Aborts when the caller is gone: its stream was canceled or its request aborted.
	const gone = new AbortController();
	const leave = () => {
		listening = false;
		gone.abort();
	};
	request?.signal.addEventListener('abort', leave, { once: true });
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (line: object) => {
				if (!listening) return;
				// An update that is not JSON is dropped alone; the answer still comes.
				const { data: text, error } = trySync({
					try: () => JSON.stringify(line),
					catch: (cause) => ServeError.DroppedLine({ cause }),
				});
				if (error !== null) {
					serveLog.warn(error);
					return;
				}
				try {
					controller.enqueue(encoder.encode(`${text}\n`));
				} catch {
					leave();
				}
			};
			// Every stream ends with an answer: a throw anywhere before it is
			// Threw, since serve cannot say how far the call got.
			void Promise.resolve()
				.then(() =>
					answering((update) => send({ update: update ?? null }), gone.signal),
				)
				.catch((cause: unknown) => {
					serveLog.error(ServeError.Unanswered({ cause }));
					return ActionError.Threw({ message: extractErrorMessage(cause) });
				})
				.then((answer) => {
					send({ answer });
					if (listening) controller.close();
				});
		},
		cancel() {
			leave();
		},
	});
	return new Response(body, { headers: JSON_LINES });
}

/** Every app and action serve offers, as `GET /actions/` answers it. */
function listingOf({ apps, problem }: Program): Listing {
	return {
		version: packageJson.version,
		...(problem === undefined ? {} : { problem }),
		apps: Object.entries(apps).map(([name, app]) => ({
			name,
			description: app.description,
			actions: Object.entries(app.actions).map(([action, run]) => ({
				name: action,
				description: run.description,
				input: run.input,
			})),
		})),
	};
}

/** The program as MCP is given it: every action not marked `mcp: false`. */
function offeredToMcp(program: Program): Program {
	return {
		...program,
		apps: Object.fromEntries(
			Object.entries(program.apps).map(([name, app]) => [
				name,
				{
					...app,
					actions: Object.fromEntries(
						Object.entries(app.actions).filter(
							([, action]) => action.mcp !== false,
						),
					),
				},
			]),
		),
	};
}

/**
 * A UI page's policy. Another site may not frame it and trick a click. Its
 * scripts, workers included, come only from its own folder's address, so a
 * script saved anywhere else in the home, which `/files/` would send from
 * the same origin, cannot run as the UI. `host` is the request's, which a
 * guard has already checked.
 */
const uiPolicy = (host: string, app: string) =>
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
 * Where the built file `encoded` names in the UI folder `ui` really is, or
 * undefined when there is none or the folder now holds the home `home`'s
 * records. Where the folder leads is found once, and that one answer is both
 * checked and read from. The URL parser removes a plain `..`, but decoding
 * turns `..%2F` into one, so the file's links are followed too and it counts
 * only while it stays in that folder: neither a `..` nor a link can make a
 * file elsewhere in the home a trusted page.
 */
async function uiFile(ui: string, home: string, encoded: string) {
	try {
		const root = await realpath(ui);
		if (holdsRecords(ui, home, root)) return undefined;
		const file = await realpath(join(root, decodeURIComponent(encoded)));
		if (!within(root, file) || !(await stat(file)).isFile()) return undefined;
		return file;
	} catch {
		// Malformed, or not there.
		return undefined;
	}
}

/** The built file `encoded` names in `ui`, under `policy`, or 404 (`uiFile`). */
async function sendUi(
	ui: string,
	home: string,
	encoded: string,
	policy: string,
) {
	const file = await uiFile(ui, home, encoded);
	if (file === undefined) return notFound();
	return new Response(Bun.file(file), {
		headers: { 'content-security-policy': policy },
	});
}

/**
 * The launcher's policy: no script, frame, form or base of its own, so it
 * calls no action, and images, its manifest and inline styles from here.
 */
const LAUNCHER_POLICY = [
	"default-src 'none'",
	"img-src 'self'",
	"style-src 'unsafe-inline'",
	"manifest-src 'self'",
	"frame-ancestors 'self'",
	"form-action 'none'",
	"base-uri 'none'",
].join('; ');

/** The launcher installed as one web app, whose scope holds every UI. */
const LAUNCHER_MANIFEST = JSON.stringify({
	name: 'Epicenter',
	short_name: 'Epicenter',
	start_url: '/apps/',
	scope: '/apps/',
	display: 'standalone',
	background_color: '#fafaf9',
	theme_color: '#fafaf9',
});

/** One app as the launcher shows it. */
type Tile = { app: string; name: string; description: string; icon?: string };

/** The `href` of the first `<link rel="manifest">` in `html`, if any. */
function manifestHref(html: string) {
	for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
		if (!/\brel\s*=\s*["']?manifest\b/i.test(tag)) continue;
		return /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
			.exec(tag)
			?.slice(1)
			.find((href) => href !== undefined);
	}
	return undefined;
}

/**
 * The file under `/apps/<app>/` that `href` names relative to the page at
 * `base`, or undefined when it leads anywhere else.
 */
function inApp(app: string, base: string, href: string) {
	const url = URL.parse(href, `http://ui${base}`);
	const prefix = `/apps/${app}/`;
	if (url?.host !== 'ui' || !url.pathname.startsWith(prefix)) return undefined;
	return url.pathname;
}

/** The largest icon a manifest lists, preferring a bitmap, as sizes ranks it. */
function largestIcon(icons: unknown) {
	if (!Array.isArray(icons)) return undefined;
	const side = (icon: { sizes?: unknown }) =>
		typeof icon.sizes === 'string' && icon.sizes.includes('any')
			? 1
			: Math.max(
					0,
					...String(icon.sizes ?? '')
						.split(/\s+/)
						.map((size) => Number.parseInt(size, 10) || 0),
				);
	return icons
		.filter(
			(icon): icon is { src: string; sizes?: unknown } =>
				typeof icon?.src === 'string',
		)
		.sort((a, b) => side(b) - side(a))[0]?.src;
}

/**
 * How the launcher shows `app`: its manifest's short name and largest icon
 * when its page links one inside its own folder, and its name otherwise.
 * A UI that has none, or one that cannot be read, is still a tile.
 */
async function tileOf(
	app: string,
	ui: string,
	description: string,
	home: string,
): Promise<Tile> {
	const tile: Tile = { app, name: app, description };
	const read = async (path: string) => {
		const file = await uiFile(ui, home, path.slice(`/apps/${app}/`.length));
		return file === undefined ? undefined : Bun.file(file).text();
	};
	try {
		const page = await read(`/apps/${app}/index.html`);
		const href = page === undefined ? undefined : manifestHref(page);
		const at =
			href === undefined ? undefined : inApp(app, `/apps/${app}/`, href);
		const text = at === undefined ? undefined : await read(at);
		if (at === undefined || text === undefined) return tile;
		const manifest = JSON.parse(text) as Record<string, unknown>;
		const name = [manifest.short_name, manifest.name].find(
			(value): value is string =>
				typeof value === 'string' && value.trim() !== '',
		);
		const src = largestIcon(manifest.icons);
		const icon = src === undefined ? undefined : inApp(app, at, src);
		return {
			...tile,
			...(name === undefined ? {} : { name: name.trim() }),
			...(icon === undefined ? {} : { icon }),
		};
	} catch {
		// A manifest that is not JSON leaves the plain tile.
		return tile;
	}
}

const escapeHtml = (text: string) =>
	text.replace(
		/[&<>"']/g,
		(char) =>
			({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
				char
			] ?? char,
	);

/** The launcher page: a link to every UI, in the order the program names them. */
function launcherPage(tiles: Tile[]) {
	const items = tiles
		.map(({ app, name, description, icon }) => {
			const picture =
				icon === undefined
					? `<span class="icon blank" aria-hidden="true">${escapeHtml(name.slice(0, 1).toUpperCase())}</span>`
					: `<img class="icon" src="${escapeHtml(icon)}" alt="">`;
			return `<li><a href="/apps/${app}/" title="${escapeHtml(description)}">${picture}<span class="name">${escapeHtml(name)}</span></a></li>`;
		})
		.join('\n');
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Epicenter</title>
<link rel="manifest" href="/apps/manifest.webmanifest">
<style>
:root { color-scheme: light dark; --bg: #fafaf9; --fg: #1c1917; --tile: #e7e5e4; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1917; --fg: #fafaf9; --tile: #44403c; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; background: var(--bg); color: var(--fg);
  font: 15px/1.3 -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  padding: max(24px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right))
    max(24px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left)); }
h1 { font-size: 28px; margin: 8px 4px 24px; }
ul { list-style: none; margin: 0 auto; padding: 0; max-width: 720px;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 24px 12px; }
a { display: flex; flex-direction: column; align-items: center; gap: 8px;
  color: inherit; text-decoration: none; -webkit-tap-highlight-color: transparent; }
a:active .icon { transform: scale(.94); }
.icon { width: 64px; height: 64px; border-radius: 22.5%; object-fit: cover;
  transition: transform .1s; }
.blank { display: grid; place-items: center; background: var(--tile);
  font-size: 28px; font-weight: 600; }
.name { font-size: 12px; text-align: center; max-width: 100%;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
</head>
<body>
<h1>Epicenter</h1>
<ul>
${items}
</ul>
</body>
</html>
`;
}

/**
 * `/apps/` and its manifest for every app in `apps` that names a UI, read
 * fresh each time so a rebuilt icon shows without a restart.
 */
async function sendLauncher(
	apps: Program['apps'],
	home: string,
	file: 'page' | 'manifest',
) {
	if (file === 'manifest')
		return new Response(LAUNCHER_MANIFEST, {
			headers: {
				'content-type': 'application/manifest+json',
				'cache-control': 'no-cache',
			},
		});
	const tiles = await Promise.all(
		Object.entries(apps).flatMap(([name, app]) =>
			app.ui === undefined ? [] : [tileOf(name, app.ui, app.description, home)],
		),
	);
	return new Response(launcherPage(tiles), {
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-cache',
			'content-security-policy': LAUNCHER_POLICY,
		},
	});
}

/**
 * Every route for `program`, read from the path, with the listing and the
 * MCP tools made once. An app or action name is `[a-z0-9-]`, which no
 * percent-encoding spells, so only a file's path is decoded.
 */
function createRoute(
	program: Program,
	folder: string,
	listSchedules?: () => ScheduleListing[] | undefined,
) {
	const listing = listingOf(program);
	const offered = offeredToMcp(program);
	const mcp = createMcp(offered, listingOf(offered));
	return async (request: Request) => {
		const { method } = request;
		const { pathname } = new URL(request.url);
		if (pathname === '/')
			return method === 'POST' ? mcp(request) : methodNotAllowed('POST');
		if (pathname === '/actions/') {
			if (method !== 'GET' && method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			const schedules = listSchedules?.();
			return Response.json(
				schedules?.length ? { ...listing, schedules } : listing,
				{
					headers: { 'cache-control': 'no-store' },
				},
			);
		}
		const [first, app, action, ...rest] = pathname.slice(1).split('/');
		if (pathname === '/apps')
			return new Response(null, {
				status: 308,
				headers: { location: '/apps/' },
			});
		if (first === 'apps' && app !== undefined) {
			if (method !== 'GET' && method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			// No app's name holds a dot, so the launcher's manifest meets none.
			if (
				action === undefined &&
				(app === '' || app === 'manifest.webmanifest')
			)
				return sendLauncher(
					program.apps,
					folder,
					app === '' ? 'page' : 'manifest',
				);
			const ui =
				isName(app) && Object.hasOwn(program.apps, app)
					? program.apps[app]?.ui
					: undefined;
			if (ui === undefined) return notFound();
			// A UI's URLs are relative, so they resolve only under the slash.
			if (action === undefined)
				return new Response(null, {
					status: 308,
					headers: { location: `/apps/${app}/` },
				});
			const file = pathname.slice(`/apps/${app}/`.length) || 'index.html';
			return sendUi(
				ui,
				folder,
				file,
				uiPolicy(request.headers.get('host') ?? '', app),
			);
		}
		if (first === 'files') {
			if (method !== 'GET' && method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			return (await showFile(folder, pathname)) ?? notFound();
		}
		if (first !== 'actions' || app === undefined) return notFound();
		if (method !== 'POST') return methodNotAllowed('POST');
		if (rest.length || !isName(app) || !isName(action))
			return streamCall(async () =>
				ActionError.NotStarted({
					message: `${pathname} is not an action's address: /actions/<app>/<action>`,
					next: 'epicenter',
				}),
			);
		const input = parseJson(await request.text());
		return streamCall(
			(onUpdate, signal) =>
				callAction(program, { app, action, input }, { onUpdate, signal }),
			request,
		);
	};
}

const COMPRESSIBLE =
	/^(?:text\/|image\/svg|application\/(?:json|javascript|manifest\+json|x-ndjson))/;

/**
 * `response` gzipped when the caller accepts it. Each write is flushed, so an
 * action's update reaches its caller as it is sent rather than with the answer.
 * Files stay exact, since a media player asks for byte ranges.
 */
function gzipped(request: Request, response: Response) {
	if (
		!/^\/(?:actions|apps)\//.test(new URL(request.url).pathname) ||
		!response.ok ||
		response.body === null ||
		!COMPRESSIBLE.test(response.headers.get('content-type') ?? '')
	)
		return response;
	response.headers.append('vary', 'accept-encoding');
	if (
		request.method === 'HEAD' ||
		request.headers.has('range') ||
		!/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(
			request.headers.get('accept-encoding') ?? '',
		)
	)
		return response;
	const compressor = createGzip({ flush: zlib.Z_SYNC_FLUSH });
	// Ending the pipe either way tells the action's stream its caller is gone.
	pipeline(Readable.fromWeb(response.body as never), compressor, () => {});
	const headers = new Headers(response.headers);
	headers.set('content-encoding', 'gzip');
	headers.delete('content-length');
	return new Response(Readable.toWeb(compressor) as ReadableStream, {
		status: response.status,
		headers,
	});
}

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
 * Serve's answer to every request: the guards, then the routes for
 * `program` once it has loaded. A request that arrives while serve loads
 * waits for it.
 */
export function createHandler(
	home: Home,
	program: Promise<Program> | Program,
	listSchedules?: () => ScheduleListing[] | undefined,
) {
	const route = Promise.resolve(program).then((loaded) =>
		createRoute(loaded, home.folder, listSchedules),
	);
	return async (request: Request) =>
		sandboxed(
			guard(request, home) ?? gzipped(request, await (await route)(request)),
		);
}

/**
 * `response` with `sandbox` unless it names its own policy, as a UI page and
 * a file do. A route added later is then powerless by default, not trusted.
 */
function sandboxed(response: Response) {
	if (!response.headers.has('content-security-policy'))
		response.headers.set('content-security-policy', 'sandbox');
	return response;
}

/**
 * Serve the home until the process receives SIGINT or SIGTERM, then exit
 * with 0; the answer is only ever why serve did not start, a `NotStarted`.
 * It refuses to start outside the home's folder, since Bun reads `.env` from
 * the folder a process starts in, and when it cannot listen, such as when
 * the port is taken.
 */
export async function serveHome(home: Home): Promise<Answer> {
	const { data: folder, error: unread } = trySync({
		try: () => realpathSync(process.cwd()),
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve cannot read the folder it started in: ${extractErrorMessage(cause)}`,
			}),
	});
	if (unread !== null) return Err(unread);
	if (folder !== home.folder)
		return ActionError.NotStarted({
			message: `serve starts in your home's folder, ${home.folder}, so Bun reads its .env`,
			next: `cd ${home.folder} && epicenter serve`,
		});
	// Before any app runs, so its private files land in a private folder.
	const { data: state, error: unprepared } = trySync({
		try: () => prepareEpicenter(home.folder),
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve could not prepare .epicenter/: ${extractErrorMessage(cause)}`,
			}),
	});
	if (unprepared !== null) return Err(unprepared);
	const { data: lock, error: locked } = lockHome(state);
	if (locked !== null) return Err(locked);
	const loading = Promise.withResolvers<Program>();
	let schedules: ReturnType<typeof startSchedules>;
	// Fail on an unavailable address before any app loads.
	const { data: server, error: unheard } = trySync({
		try: () =>
			Bun.serve({
				hostname: LOOPBACK,
				port: home.port,
				idleTimeout: 0,
				maxRequestBodySize: MAX_BODY_BYTES,
				// Bun's development mode answers a throw with its stack.
				development: false,
				// An address still belongs to one listener, even across different homes.
				reusePort: false,
				fetch: createHandler(home, loading.promise, () => schedules?.list()),
				error: (error) => {
					serveLog.error(ServeError.Unanswered({ cause: error }));
					return sandboxed(
						new Response('serve could not answer', { status: 500 }),
					);
				},
			}),
		catch: (cause) =>
			ActionError.NotStarted({
				message:
					(cause as NodeJS.ErrnoException | undefined)?.code === 'EADDRINUSE'
						? `Port ${home.port} is in use. If that is not this home's serve, set another port in ${home.folder}/package.json.`
						: `serve could not listen on ${LOOPBACK}:${home.port}: ${extractErrorMessage(cause)}`,
			}),
	});
	if (unheard !== null) {
		lock.close();
		return Err(unheard);
	}
	// One app's stray timer or late rejection must not stop every app.
	process.on('unhandledRejection', (cause) =>
		serveLog.error(ServeError.Unhandled({ cause })),
	);
	process.on('uncaughtException', (cause) =>
		serveLog.error(ServeError.Uncaught({ cause })),
	);
	const stopping = Promise.withResolvers<void>();
	const stop = () => {
		schedules?.stop();
		stopping.resolve();
	};
	process.once('SIGINT', stop);
	process.once('SIGTERM', stop);
	try {
		const program = await Promise.race([
			loadProgram(home.folder),
			stopping.promise,
		]);
		if (program) {
			schedules = startSchedules(program);
			loading.resolve(program);
			const base = `http://${LOOPBACK}:${home.port}`;
			writeErr(`Listening on ${base}. The listing: ${base}/actions/`);
			if (program.problem) writeErr(program.problem);
			await stopping.promise;
		}
		// Keep the lock while any app code can still run. Exit cuts pending calls.
		await server.stop(true);
		return process.exit(0);
	} catch (cause) {
		serveLog.error(ServeError.Uncaught({ cause }));
		return process.exit(1);
	} finally {
		lock.close();
	}
}
