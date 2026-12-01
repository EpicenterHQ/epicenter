/**
 * `GET /files/<path>`: the home's folder, read-only. A file's link is its
 * path: a file is sent as it is, and a folder as a list of links.
 */

import { readdir, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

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
 * What a file of `type` is sent with. A page's scripts run on an origin of
 * their own, so they can read no file and call no action. Chrome plays a video
 * only on serve's origin, where a video runs no script.
 */
function headersFor(type: string) {
	const sandbox = /^(?:video|audio)\//.test(type)
		? 'allow-same-origin'
		: 'allow-scripts';
	return {
		'content-security-policy': `sandbox ${sandbox}; frame-ancestors 'self'`,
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
export async function showFile(folder: string, pathname: string) {
	try {
		const asked = decodeURIComponent(pathname.slice('/files/'.length));
		// A `..` starts with a dot too.
		if (!isShown(asked)) return undefined;
		const home = await realpath(folder);
		const path = await realpath(join(home, asked));
		const inHome = path === home || path.startsWith(home + sep);
		if (!isShown(inHome ? relative(home, path) : path)) return undefined;
		const found = await stat(path);
		if (found.isFile()) {
			const file = Bun.file(path);
			return new Response(file, { headers: headersFor(file.type) });
		}
		if (!found.isDirectory()) return undefined;
		// Relative links resolve only under the slash.
		if (!pathname.endsWith('/'))
			return new Response(null, {
				status: 302,
				headers: { location: `${pathname}/` },
			});
		const links = (await readdir(path, { withFileTypes: true }))
			.filter(({ name }) => isShown(name))
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((entry) => {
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
