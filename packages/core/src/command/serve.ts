/**
 * `epicenter serve`: one address for the command, agents and UIs.
 *
 * ```txt
 * GET  /                        open the built-in interface at /apps/home.ui/
 * POST /mcp or /                MCP, one tool per eligible action
 * GET  /actions/                every app, action, description and input schema
 * POST /actions/<app>/<action>  run one action; the body is JSON or multipart
 * GET  /apps/                  a launcher: a link to every app's UI, with its icon
 * GET  /apps/<app>/<file>       the app's built UI, from .epicenter/ui/<app>/
 * GET  /files/<path>            a file in the home, or a folder's list
 * POST /serve/restart           check the program, then restart in place
 * ```
 *
 * Serve imports the home's `epicenter.ts` once, when it starts, and answers
 * every request from that one program until it stops or is asked to
 * restart (`program.ts`, `restart.ts`). A call's
 * answer is JSON lines: `{"update": value}` for each update the action
 * sends, then `{"answer": {data, error}}`. A call refused before it begins
 * is a 200 with that one line, a `NotStarted`; any other status means serve
 * did not take the call. An action runs to its end whether or not its
 * caller stays, and serve writes one line to stderr when it ends. Answers and
 * UIs and larger text files can be gzipped. Ranges stay byte exact.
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
 * Only app UIs can run scripts on serve's origin and call actions. The
 * launcher and direct media responses block scripts. Other files run in a
 * sandbox whose `Origin: null` the guards refuse. A UI's scripts may come only
 * from its own folder, so a file saved in the home cannot run as one. A UI
 * is what `epicenter build` wrote, read on each request, so a rebuild shows
 * without a restart.
 *
 * A request from the command also names its home, and serve refuses one for
 * another home with 409.
 */

import { lstat, realpath, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { createGzip, constants as zlib } from 'node:zlib';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { createLogger } from 'wellcrafted/logger';
import { Err, trySync } from 'wellcrafted/result';
import packageJson from '../../package.json' with { type: 'json' };
import type { Answer } from '../answer.js';
import { ActionError } from '../answer.js';
import {
	type ConsoleEntry,
	HOME_HEADER,
	type Listing,
	type Restart,
	type ScheduleListing,
} from '../call.js';
import { prepareEpicenter } from '../disk.js';
import { isName } from '../name.js';
import { builtUi } from '../paths.js';
import { fileCache, showFile } from './files.js';
import type { Home } from './home.js';
import { lockHome } from './home-lock.js';
import { createMcp } from './mcp.js';
import { stderrJsonLines, writeErr } from './output.js';
import { holdsRecords, loadProgram, type Program, within } from './program.js';
import {
	canExecSelf,
	checkProgram,
	execSelf,
	stopDescendants,
} from './restart.js';
import { callAction } from './run.js';
import { startSchedules } from './schedules.js';

/** Serve listens only here. */
const LOOPBACK = '127.0.0.1';

/** Bun's limit covers every route, so it only stops what no disk would hold. */
const MAX_BODY_BYTES = 2 ** 50;

/** What serve could not do in the background. Nobody awaits it, so it is logged. */
const ServeError = defineErrors({
	DroppedLine: ({ cause }: { cause: unknown }) => ({
		message: `Dropped an update that is not JSON: ${extractErrorMessage(cause)}`,
	}),
	Unhandled: ({ cause }: { cause: unknown }) => ({
		message: `A promise nothing awaited rejected: ${extractErrorMessage(cause)}`,
	}),
	Uncaught: ({ cause }: { cause: unknown }) => ({
		message: `An error nothing caught was thrown: ${extractErrorMessage(cause)}`,
	}),
	LeftRunning: ({ pids }: { pids: number[] }) => ({
		message: `A restart left processes serve started still running: ${pids.join(', ')}`,
	}),
	NotReplaced: ({ cause }: { cause: unknown }) => ({
		message: `serve stopped to restart and could not start again: ${extractErrorMessage(cause)}`,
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
	const cancelled = new AbortController();
	const signal = request
		? AbortSignal.any([request.signal, cancelled.signal])
		: cancelled.signal;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			if (signal.aborted) return controller.close();
			const send = (line: object) => {
				if (signal.aborted) return;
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
					cancelled.abort();
				}
			};
			void Promise.resolve()
				.then(() =>
					answering((update) => send({ update: update ?? null }), signal),
				)
				.then((answer) => {
					send({ answer });
					if (!cancelled.signal.aborted) controller.close();
				});
		},
		cancel(reason) {
			cancelled.abort(reason);
		},
	});
	return new Response(body, { headers: JSON_LINES });
}

/** Every app and action serve offers, as `GET /actions/` answers it. */
function listingOf({ apps, problem }: Program, startedAt: string): Listing {
	return {
		version: packageJson.version,
		startedAt,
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
type Tile = { app: string; name: string; icon?: string; unbuilt?: true };

/** The `href` of the first `<link rel="manifest" href="...">` in `html`. */
function manifestHref(html: string) {
	const tag = html.match(/<link\b[^>]*\brel=["']manifest["'][^>]*>/i)?.[0];
	return tag?.match(/\bhref=["']([^"']*)["']/i)?.[1];
}

/**
 * The path under `/apps/<app>/` that `href` names relative to `base`, or
 * undefined when it leads anywhere else.
 */
function inApp(app: string, base: string, href: string) {
	const url = URL.parse(href, `http://ui${base}`);
	const prefix = `/apps/${app}/`;
	if (url?.host !== 'ui' || !url.pathname.startsWith(prefix)) return undefined;
	return url.pathname;
}

/**
 * How the launcher shows `app`: the short name and first icon of the
 * manifest its built page links inside its own build, or its name alone,
 * as for an app not built yet.
 */
async function tileOf(app: string, home: string): Promise<Tile> {
	const built = builtUi(home, app);
	const read = async (path: string) => {
		const file = await uiFile(built, home, path.slice(`/apps/${app}/`.length));
		return file === undefined ? undefined : Bun.file(file).text();
	};
	try {
		const html = await read(`/apps/${app}/index.html`);
		if (html === undefined) return { app, name: app, unbuilt: true };
		const href = manifestHref(html);
		const at =
			href === undefined ? undefined : inApp(app, `/apps/${app}/`, href);
		const text = at === undefined ? undefined : await read(at);
		if (at === undefined || text === undefined) return { app, name: app };
		const { short_name, name, icons } = JSON.parse(text);
		const src = Array.isArray(icons) ? icons[0]?.src : undefined;
		return {
			app,
			name:
				[short_name, name].find((n) => typeof n === 'string' && n.trim()) ??
				app,
			icon: typeof src === 'string' ? inApp(app, at, src) : undefined,
		};
	} catch {
		// A manifest that is not JSON leaves the plain tile.
		return { app, name: app };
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

/** The launcher page: a link to every UI, alphabetically by display name. */
function launcherPage(tiles: Tile[], agent: string) {
	// iPad may send the Mac user agent. The media query checks for touch
	// and hides the instructions when launched from the Home Screen.
	const safari =
		/iPhone|iPad|Macintosh/.test(agent) &&
		/Version\/\S+ .*Safari\//.test(agent) &&
		!/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(agent);
	const items = tiles
		.sort((a, b) => a.name.localeCompare(b.name) || a.app.localeCompare(b.app))
		.map(({ app, name, icon }) => {
			const picture =
				icon === undefined
					? `<span class="icon blank" aria-hidden="true">${escapeHtml(name.slice(0, 1).toUpperCase())}</span>`
					: `<img class="icon" src="${escapeHtml(icon)}" alt="">`;
			return `<li><a href="/apps/${app}/">${picture}<span class="name">${escapeHtml(name)}</span></a></li>`;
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
header { display: flex; align-items: center; justify-content: space-between; max-width: 720px; margin: 0 auto 20px; }
h1 { font-size: 28px; margin: 0; }
details { display: none; margin: 0 auto 24px; max-width: 720px; line-height: 1.5; }
@media (display-mode: browser) and (any-pointer: coarse) { details { display: block; } }
summary { cursor: pointer; font-weight: 600; padding: 10px 0; }
details p { margin: 8px 0; }
ul { list-style: none; margin: 0 auto; padding: 0; max-width: 720px;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 24px 12px; }
a { display: flex; flex-direction: column; align-items: center; gap: 8px;
  color: inherit; text-decoration: none; -webkit-tap-highlight-color: transparent; }
header a { padding: 12px; border-radius: 12px; background: var(--tile); font-weight: 600; }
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
<header><h1>Launcher</h1><a href="/apps/home.ui/">Home</a></header>
${
	safari
		? `<details>
<summary>Add to Home Screen</summary>
<p>For one icon that opens all your apps, stay on this page. For a single app, open it first.</p>
<p>Tap <strong>Share</strong> in Safari (under <strong>•••</strong> if hidden), then <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if shown and tap <strong>Add</strong>.</p>
</details>`
		: ''
}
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
	agent: string,
) {
	if (file === 'manifest')
		return new Response(LAUNCHER_MANIFEST, {
			headers: {
				'content-type': 'application/manifest+json',
				'cache-control': 'no-cache',
			},
		});
	const tiles = await tilesFor(apps, home);
	return new Response(launcherPage(tiles, agent), {
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-cache',
			'content-security-policy': LAUNCHER_POLICY,
			vary: 'user-agent',
		},
	});
}

function tilesFor(apps: Program['apps'], home: string) {
	return Promise.all(
		Object.entries(apps).flatMap(([name, app]) =>
			app.ui === undefined ? [] : [tileOf(name, home)],
		),
	);
}

function presentation(apps: Program['apps']) {
	const entries: Record<string, ConsoleEntry> = Object.create(null);
	const first = new Map<object, string>();
	for (const [app, { actions }] of Object.entries(apps)) {
		for (const [action, { run }] of Object.entries(actions)) {
			const address = `${app}.${action}`;
			const shared = first.get(run);
			if (!shared) first.set(run, address);
			if (!shared && !run.console && !run.readOnly) continue;
			const { title, detail, addressOnly, confirm } = run.console ?? {};
			entries[address] = {
				title,
				detail,
				addressOnly,
				readOnly: run.readOnly,
				confirm,
				shared,
			};
		}
	}
	return entries;
}

// Both source tests and the installed command read the bundle shipped by core.
// A dot in home.ui keeps this address outside every app's namespace.
async function homePage(
	request: Request,
	folder: string,
	program: Program,
	listing: Listing,
	path: string,
) {
	const headers = { 'cache-control': 'no-store' };
	if (path === 'catalog.json') {
		const collections = Object.entries(program.data ?? {}).map(
			([name, { description, fields }]) => ({
				name,
				description,
				fields: Object.keys(fields),
			}),
		);
		// An app without a built page opens its action list in the console.
		const tiles = (await tilesFor(program.apps, folder)).filter(
			(tile) => !tile.unbuilt,
		);
		return Response.json(
			{
				...listing,
				presentation: presentation(program.apps),
				tiles,
				collections,
			},
			{ headers },
		);
	}
	if (path.startsWith('folders/') && path.endsWith('/'))
		return (
			(await showFile(folder, '/files/' + path.slice('folders/'.length), {
				directoryOnly: true,
			})) ?? notFound()
		);
	if (path.startsWith('data/')) {
		// A navigation or embedded resource must not trigger a collection read.
		if (request.headers.get('x-epicenter-read') !== 'collection')
			return forbidden();
		const name = path.slice('data/'.length);
		const collection =
			program.data && Object.hasOwn(program.data, name)
				? program.data[name]
				: undefined;
		if (!collection || !isName(name)) return notFound();
		try {
			return Response.json(await collection.list(), { headers });
		} catch (cause) {
			return new Response(extractErrorMessage(cause), { status: 500, headers });
		}
	}
	if (path !== '' && !/^assets\/[a-zA-Z0-9_.-]+\.(?:js|css|woff2)$/.test(path))
		return notFound();
	const file = Bun.file(
		join(import.meta.dir, '../../dist/home', path || 'index.html'),
	);
	if (!(await file.exists())) return notFound();
	return new Response(file, {
		headers: {
			'cache-control': 'no-cache',
			'x-content-type-options': 'nosniff',
			'content-security-policy':
				uiPolicy(request.headers.get('host') ?? '', 'home.ui') +
				"; default-src 'none'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; manifest-src 'self'; form-action 'none'",
		},
	});
}

type ListSchedules = () => ScheduleListing[] | undefined;

/** The listing and action calls share the same registered actions. */
function serveActions({
	program,
	listing,
	listSchedules,
}: {
	program: Program;
	listing: Listing;
	listSchedules?: ListSchedules;
}) {
	return (request: Request, { pathname }: URL) => {
		if (pathname === '/actions/') {
			if (request.method !== 'GET' && request.method !== 'HEAD')
				return methodNotAllowed('GET, HEAD');
			const schedules = listSchedules?.();
			return Response.json(
				schedules?.length ? { ...listing, schedules } : listing,
				{ headers: { 'cache-control': 'no-store' } },
			);
		}
		if (request.method !== 'POST') return methodNotAllowed('POST');
		// A name cannot contain a percent escape. Only file paths are decoded.
		const [app, action, extra] = pathname
			.slice('/actions/'.length)
			.split('/', 3);
		if (extra !== undefined || !isName(app) || !isName(action))
			return streamCall(async () =>
				ActionError.NotStarted({
					message: `${pathname} is not an action's address: /actions/<app>/<action>`,
					next: 'epicenter',
				}),
			);
		return streamCall(
			(onUpdate, signal) =>
				callAction(
					program,
					{ app, action, input: request },
					{ onUpdate, signal },
				),
			request,
		);
	};
}

/** The built-in home, the launcher and each app's own build. */
function serveApps({
	program,
	folder,
	listing,
}: {
	program: Program;
	folder: string;
	listing: Listing;
}) {
	return (request: Request, { pathname }: URL) => {
		if (pathname === '/apps')
			return new Response(null, {
				status: 308,
				headers: { location: '/apps/' },
			});
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return methodNotAllowed('GET, HEAD');
		if (pathname.startsWith('/apps/home.ui/'))
			return homePage(
				request,
				folder,
				program,
				listing,
				pathname.slice('/apps/home.ui/'.length),
			);
		if (pathname === '/apps/' || pathname === '/apps/manifest.webmanifest')
			return sendLauncher(
				program.apps,
				folder,
				pathname === '/apps/' ? 'page' : 'manifest',
				request.headers.get('user-agent') ?? '',
			);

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

function serveFiles({
	folder,
	render,
}: {
	folder: string;
	render: Program['view'];
}) {
	return async (request: Request, { pathname, searchParams }: URL) => {
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return methodNotAllowed('GET, HEAD');
		const name = searchParams.get('view');
		return (
			(await showFile(folder, pathname, {
				view: name === null ? undefined : { name, request },
				render,
			})) ?? notFound()
		);
	};
}

/** Build the handlers once per program, sharing one listing with the home UI. */
function createRoute(
	program: Program,
	folder: string,
	startedAt: string,
	listSchedules?: ListSchedules,
) {
	const listing = listingOf(program, startedAt);
	const mcp = createMcp(program, listing.version);
	const actions = serveActions({ program, listing, listSchedules });
	const apps = serveApps({ program, folder, listing });
	const files = serveFiles({ folder, render: program.view });

	return (request: Request, url: URL) => {
		const { pathname } = url;
		if (pathname === '/' || pathname === '/mcp') {
			if (request.method === 'POST') return mcp(request);
			// A GET from an MCP client asks for a stream. We only offer POST.
			const accept = request.headers.get('accept') ?? '';
			if (
				pathname === '/' &&
				(request.method === 'GET' || request.method === 'HEAD') &&
				accept.includes('text/html') &&
				!accept.includes('text/event-stream')
			)
				return new Response(null, {
					status: 302,
					headers: { location: '/apps/home.ui/', vary: 'accept' },
				});
			return methodNotAllowed('POST');
		}
		if (pathname.startsWith('/actions/')) return actions(request, url);
		// Keep diagnostics and the separate restart route available for recovery.
		if (program.problem !== undefined) return notFound();
		if (pathname === '/apps' || pathname.startsWith('/apps/'))
			return apps(request, url);
		if (pathname === '/files' || pathname.startsWith('/files/'))
			return files(request, url);
		return notFound();
	};
}

const COMPRESSIBLE =
	/^(?:text\/|image\/svg|application\/(?:json|javascript|manifest\+json|x-ndjson))/;

/**
 * `response` gzipped when the caller accepts it. Each write is flushed, so an
 * action's update reaches its caller as it is sent rather than with the answer.
 * Revalidate before streaming. Ranges always use the original bytes.
 */
function gzipped(request: Request, { pathname }: URL, response: Response) {
	const headersIn = response.headers;
	const tag = headersIn.get('etag');
	const compress =
		/^\/(?:actions|apps|files)\//.test(pathname) &&
		response.ok &&
		response.body !== null &&
		(tag === null || Number(headersIn.get('content-length')) >= 1024) &&
		COMPRESSIBLE.test(headersIn.get('content-type') ?? '');
	if (compress) headersIn.append('vary', 'accept-encoding');
	if (
		tag &&
		response.status === 200 &&
		(request.method === 'GET' || request.method === 'HEAD') &&
		request.headers
			.get('if-none-match')
			?.split(',')
			.some(
				(value) =>
					value.trim() === '*' ||
					value.trim().replace(/^W\//, '') === tag.slice(2),
			)
	) {
		const headers = new Headers(headersIn);
		headers.delete('content-length');
		return new Response(null, { status: 304, headers });
	}
	if (!compress || !response.body) return response;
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

/** Who asked for a restart, as far as the request says. */
function callerOf({ headers }: Request) {
	const named = (['tailscale-user-login', 'origin', 'user-agent'] as const)
		.map((name) => headers.get(name))
		.filter((value) => value);
	return named.length ? named.join(', ') : 'a caller that named nothing';
}

/** Long enough for the answer to a restart to leave before serve stops listening. */
const FLUSH_MS = 100;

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
 * It moves to the home's folder first, so a relative path means the same
 * wherever serve was started, and refuses when it cannot listen, such as
 * when the port is taken.
 *
 * `POST /serve/restart` replaces the process with a fresh copy of itself
 * (`restart.ts`), and only after `epicenter serve check` says the program
 * loads: a program that does not load is the one mistake that takes every
 * app down at once. It asks nothing of running work, which a power cut
 * would stop the same way.
 */
export async function serveHome(home: Home): Promise<Answer> {
	const { error: unmoved } = trySync({
		try: () => process.chdir(home.folder),
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve could not move to ${home.folder}: ${extractErrorMessage(cause)}`,
			}),
	});
	if (unmoved !== null) return Err(unmoved);
	// Before any app runs, so its private files land in a private folder.
	const { data: paths, error: unprepared } = trySync({
		try: () => prepareEpicenter(home.folder),
		catch: (cause) =>
			ActionError.NotStarted({
				message: `serve could not prepare .epicenter/: ${extractErrorMessage(cause)}`,
			}),
	});
	if (unprepared !== null) return Err(unprepared);
	const { data: lock, error: locked } = lockHome(paths.root);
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
				fetch: createHandler(home, loading.promise, {
					listSchedules: () => schedules?.list(),
					restart: (request) => restart(request),
				}),
				error: (error) => {
					serveLog.error(error);
					return sandboxed(
						new Response('serve could not answer', { status: 500 }),
					);
				},
			}),
		catch: (cause) =>
			ActionError.NotStarted({
				message:
					(cause as NodeJS.ErrnoException | undefined)?.code === 'EADDRINUSE'
						? `Port ${home.port} is in use. If that is not this home's serve, use --port <number> before the command.`
						: `serve could not listen on ${LOOPBACK}:${home.port}: ${extractErrorMessage(cause)}`,
			}),
	});
	if (unheard !== null) {
		lock.close();
		return Err(unheard);
	}
	let restarting = false;
	let replacing = false;
	/** Stop what serve started, then become a fresh serve. Nothing here waits for running work. */
	const replace = async () => {
		replacing = true;
		schedules?.stop();
		// Stops listening; a call under way keeps its connection until the close below.
		void server.stop();
		const left = await stopDescendants();
		if (left.length) serveLog.warn(ServeError.LeftRunning({ pids: left }));
		await server.stop(true);
		lock.close();
		try {
			execSelf(home.folder);
		} catch (cause) {
			serveLog.error(ServeError.NotReplaced({ cause }));
			process.exit(1);
		}
	};
	const restart = async (request: Request): Promise<Restart> => {
		if (!canExecSelf())
			return {
				restarting: false,
				problem:
					'This Bun has no process.execve, so serve cannot restart itself. Stop serve and start it again.',
			};
		if (restarting)
			return {
				restarting: false,
				problem:
					'A restart is already under way; run epicenter in a moment to see it.',
			};
		restarting = true;
		// Whatever the check does, a refusal leaves the route open to the next request.
		const problem = await checkProgram(home.folder).catch(
			(cause: unknown) =>
				`The check could not run: ${extractErrorMessage(cause)}`,
		);
		if (problem !== undefined) {
			restarting = false;
			writeErr(
				`Not restarting, asked by ${callerOf(request)}: the check failed.\n${problem}`,
			);
			return {
				restarting: false,
				problem: `serve did not restart and is still running.\n${problem}`,
			};
		}
		writeErr(`Restarting, asked by ${callerOf(request)}`);
		setTimeout(() => void replace(), FLUSH_MS);
		return { restarting: true };
	};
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
		const program = await Promise.race([loadProgram(home), stopping.promise]);
		if (program) {
			// A program that finishes loading while serve stops to restart runs no schedule.
			if (!replacing) schedules = startSchedules(program);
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
