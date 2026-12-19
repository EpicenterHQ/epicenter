/**
 * `GET /files/<path>`: the home's folder, read-only. A file's link is its
 * path: a file is sent as it is, and a folder as a list of links.
 */

import { readdir, realpath, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createLogger } from 'wellcrafted/logger';
import type { View } from '../epicenter.js';
import { stderrJsonLines } from './output.js';
import { within } from './program.js';

const fileLog = createLogger('epicenter/files', stderrJsonLines);

/**
 * Whether a path may be shown. No name in it starts with a dot, which hides
 * `.env`, `.git`, sign-ins in `.epicenter/` and scratch in `.tmp/`, and none
 * is `node_modules`. `.agents`, which holds skills, is the exception.
 */
const isShown = (path: string) =>
	path
		.split(/[\\/]/)
		.every(
			(name) =>
				name === '.agents' ||
				(!name.startsWith('.') && name !== 'node_modules'),
		);

/** Text whose own media type a browser downloads, such as `.svelte` and `.toml`. */
const DOWNLOADED_TEXT = /^application\/(?:octet-stream|toml|x-sh|x-subrip)/;

/**
 * Chrome needs the media URL's origin and WebKit's native player breaks
 * under a script-blocking sandbox. Block file scripts directly for media.
 * Other files can run scripts only on an isolated origin.
 */
function headersFor(type: string) {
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

/**
 * What `/files/` answers for `pathname`, or undefined when nothing is shown
 * there. The rule holds for the path asked for and for where it leads, so a
 * link cannot show a hidden file. A link out of the home is the owner's, such
 * as a skill kept in another repository, and is followed under the same rule.
 */
export async function showFile(
	folder: string,
	pathname: string,
	options: {
		directoryOnly?: boolean;
		view?: { name: string; request: Request } | undefined;
		render?: View | undefined;
	} = {},
) {
	try {
		const { directoryOnly, view, render } = options;
		const asked = decodeURIComponent(pathname.slice('/files/'.length));
		// A `..` starts with a dot too.
		if (!isShown(asked)) return undefined;
		const home = await realpath(folder);
		const path = await realpath(join(home, asked));
		if (!isShown(within(home, path) ? relative(home, path) : path))
			return undefined;
		const found = await stat(path);
		if (found.isFile()) {
			if (directoryOnly) return undefined;
			const file = Bun.file(path);
			if (view && render) {
				if (!view.name)
					return new Response('Unknown file view', { status: 400 });
				try {
					const result = await render({ ...view, path: asked, file });
					if (result === undefined)
						return new Response('Unknown file view', { status: 400 });
					// Forward only the representation. A view cannot set cookies, redirect or relax the sandbox.
					if (
						!(result instanceof Response) ||
						result.status === 206 ||
						(result.status >= 300 && result.status < 400)
					)
						return new Response('Invalid file view response', { status: 500 });
					return new Response(result.body, {
						status: result.status,
						headers: {
							'content-type':
								result.headers.get('content-type') ??
								'application/octet-stream',
							'cache-control': 'private, no-store',
							'referrer-policy': 'no-referrer',
							'x-content-type-options': 'nosniff',
							'content-security-policy':
								"sandbox; frame-ancestors 'self'; default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'self'; base-uri 'none'",
						},
					});
				} catch (cause) {
					fileLog.error(new Error('Could not render file', { cause }));
					return new Response('Could not render file', { status: 500 });
				}
			}
			return new Response(file, {
				headers: { ...headersFor(file.type), ...fileCache(found) },
			});
		}
		if (!found.isDirectory()) return undefined;
		// Relative links resolve only under the slash.
		if (!pathname.endsWith('/'))
			return new Response(null, {
				status: 302,
				headers: { location: `${pathname}/` },
			});
		const entries = (await readdir(path, { withFileTypes: true }))
			.filter(({ name }) => isShown(name))
			.sort((a, b) => a.name.localeCompare(b.name));
		if (directoryOnly)
			return Response.json(
				entries.map((entry) => ({
					name: entry.name,
					folder: entry.isDirectory(),
				})),
				{ headers: { 'cache-control': 'no-store' } },
			);
		const links = entries.map((entry) => {
			const slash = entry.isDirectory() ? '/' : '';
			return `<p><a href="./${encodeURIComponent(entry.name)}${slash}">${Bun.escapeHTML(entry.name)}${slash}</a>`;
		});
		return new Response(
			`<!doctype html><meta name="viewport" content="width=device-width">${links.join('\n')}`,
			{ headers: headersFor('text/html') },
		);
	} catch {
		// Malformed, or not there.
		return undefined;
	}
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
