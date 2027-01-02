/**
 * Shared static file serving for `epicenter serve` and opt-in `staticFiles()`.
 *
 * One safe path-resolution primitive (`resolveStaticFile`) backs both:
 * - mounted app paths (trusted PWA policy in `ui.ts`)
 * - `staticFiles(root, options)` (sandboxed policy for userland mounts in `fetch`)
 */

import { realpathSync, statSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { validFileKey } from '../file-key.js';
import { within } from './program.js';

const notFound = () => new Response('Not found', { status: 404 });
const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

/**
 * Resolve `encoded` inside `root` with symlinks followed, returning the
 * real root, real file path, and `stat` when it is an existing file inside
 * `root`, or `undefined` when malformed, missing, or outside `root`.
 */
export async function resolveStaticFile(
	root: string,
	encoded: string,
	{ allowRoot }: { allowRoot?: (realRoot: string) => boolean } = {},
) {
	try {
		const realRoot = await realpath(root);
		if (allowRoot && !allowRoot(realRoot)) return undefined;
		const file = await realpath(join(realRoot, decodeURIComponent(encoded)));
		if (!within(realRoot, file)) return undefined;
		const found = await stat(file);
		if (!found.isFile()) return undefined;
		return { root: realRoot, file, stat: found };
	} catch {
		return undefined;
	}
}

/** Read-only downloads from a trusted folder. No listings or hidden paths. */
export function directory(path: string) {
	const root = realpathSync(path);
	if (!statSync(root).isDirectory()) throw Error('Expected a folder');
	return {
		async get(key: string) {
			if (!validFileKey(key)) return;
			const found = await resolveStaticFile(root, encodeURIComponent(key), {
				allowRoot: (current) => current === root,
			});
			if (
				!found ||
				!validFileKey(relative(root, found.file).split(sep).join('/'))
			)
				return;
			return Bun.file(found.file);
		},
	};
}

/** Text whose own media type a browser downloads, such as `.svelte` and `.toml`. */
const DOWNLOADED_TEXT = /^application\/(?:octet-stream|toml|x-sh|x-subrip)/;

/**
 * Chrome needs the media URL's origin and WebKit's native player breaks
 * under a script-blocking sandbox. Block file scripts directly for media.
 * Other files can run scripts only on an isolated origin.
 */
function sandboxedHeadersFor(type: string) {
	const policy = /^(?:video|audio)\//.test(type)
		? "script-src 'none'; object-src 'none'"
		: 'sandbox allow-scripts';
	return {
		'content-security-policy': `${policy}; frame-ancestors 'self'`,
		'content-type': DOWNLOADED_TEXT.test(type)
			? 'text/plain; charset=utf-8'
			: type.replace(/^(text\/[^;]+)$/, '$1; charset=utf-8'),
		'x-content-type-options': 'nosniff',
	};
}

// A weak validator for private revalidation across identity and gzip.
// Never usable as proof of approval or as a strong If-Range validator.
export function fileCache(file: {
	size: number;
	mtimeMs: number;
	ctimeMs: number;
	ino: number;
}) {
	return {
		'cache-control': 'private, no-cache',
		'content-length': String(file.size),
		etag: `W/"${file.ino}-${file.size}-${file.mtimeMs}-${file.ctimeMs}"`,
	};
}

export type StaticFilesOptions = {
	/** URL prefix to strip before resolving under `root`, e.g. `'/files/'`. */
	prefix?: string;
	/** Dotfile directory/file names allowed through (e.g. `['.agents']`). */
	allowDotfiles?: readonly string[];
	/** Render HTML directory listings when a path resolves to a folder. */
	list?: boolean;
};

/**
 * Serve files from `root` under a sandboxed CSP so untrusted files (HTML
 * previews, attachments, data exports) can never run scripts on serve's
 * origin. Mount in `defineEpicenter({ fetch })`.
 */
export function staticFiles(
	root: string,
	{ prefix = '', allowDotfiles = [], list = false }: StaticFilesOptions = {},
) {
	const allowed = new Set(allowDotfiles);
	const isShown = (path: string) =>
		path
			.split(/[\\/]/)
			.every(
				(name) =>
					allowed.has(name) ||
					(!name.startsWith('.') && name !== 'node_modules'),
			);
	const normalizedPrefix = prefix.endsWith('/')
		? prefix
		: prefix
			? `${prefix}/`
			: '';
	const barePrefix = normalizedPrefix.slice(0, -1);

	return async (request: Request) => {
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return methodNotAllowed('GET, HEAD');
		const { pathname } = new URL(request.url);
		if (normalizedPrefix) {
			if (pathname === barePrefix) {
				if (!list) return notFound();
				return new Response(null, {
					status: 302,
					headers: { location: normalizedPrefix },
				});
			}
			if (!pathname.startsWith(normalizedPrefix)) return notFound();
		}
		const relativeUrl = normalizedPrefix
			? pathname.slice(normalizedPrefix.length)
			: pathname.replace(/^\/+/, '');
		try {
			const asked = decodeURIComponent(relativeUrl);
			// A `..` segment starts with a dot too.
			if (!isShown(asked)) return notFound();
			const realRoot = await realpath(root);
			const path = await realpath(join(realRoot, asked));
			if (!isShown(within(realRoot, path) ? relative(realRoot, path) : path))
				return notFound();
			const found = await stat(path);
			if (found.isFile()) {
				const file = Bun.file(path);
				return new Response(file, {
					headers: { ...sandboxedHeadersFor(file.type), ...fileCache(found) },
				});
			}
			if (!found.isDirectory() || !list) return notFound();
			// Relative links resolve only under the trailing slash.
			if (!pathname.endsWith('/'))
				return new Response(null, {
					status: 302,
					headers: { location: `${pathname}/` },
				});
			const entries = (await readdir(path, { withFileTypes: true }))
				.filter(({ name }) => isShown(name))
				.sort((a, b) => a.name.localeCompare(b.name));
			const links = entries.map((entry) => {
				const slash = entry.isDirectory() ? '/' : '';
				return `<p><a href="./${encodeURIComponent(entry.name)}${slash}">${Bun.escapeHTML(entry.name)}${slash}</a>`;
			});
			return new Response(
				`<!doctype html><meta name="viewport" content="width=device-width">${links.join('\n')}`,
				{ headers: sandboxedHeadersFor('text/html') },
			);
		} catch {
			// Malformed URI, missing file, or unreadable path.
			return notFound();
		}
	};
}
