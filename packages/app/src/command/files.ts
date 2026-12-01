/**
 * `GET /files/<path>`: the home's folder, read-only, for its owner to look at.
 * A file's link is its path. A folder is a list of links, text opened in a tab
 * has numbered lines (`#L42`), and anything else is sent as it is.
 */

import { readdir, realpath, stat } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';

/**
 * What a file is sent with. A saved HTML file must not run on serve's origin,
 * where it could call every action, and another site may not load a file as
 * its own script or image.
 */
export const DATA_HEADERS = {
	'content-security-policy':
		"sandbox allow-same-origin; frame-ancestors 'self'",
	'cross-origin-resource-policy': 'same-origin',
};

/**
 * What a file in `previews/` is sent with. Its scripts run on an origin of
 * their own, so they can read no file and call no action. Without
 * `cross-origin-resource-policy`, a preview can load its own images, styles
 * and scripts; so can another site that knows the address, so a preview's
 * script or style holds nothing private.
 */
const PREVIEW_HEADERS = {
	'content-security-policy': "sandbox allow-scripts; frame-ancestors 'self'",
};

/** A larger text file is sent as plain text, without lines to link to. */
const MAX_LINES_BYTES = 2 * 2 ** 20;

/** What a browser opens itself, so it is not shown as lines of text. */
const OPENS = /^(?:image|video|audio|font)\/|^application\/pdf|^text\/html/;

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

/**
 * What `/files/` answers for `pathname`, or undefined when nothing is shown
 * there. The rule holds for the path asked for and for where it leads, so a
 * link cannot show a hidden file. A link out of the home is the owner's, such
 * as a skill kept in another repository, and is followed under the same rule.
 */
export async function showFile(
	folder: string,
	pathname: string,
	headers: Headers,
) {
	const asked = decoded(pathname.slice('/files/'.length));
	// A `..` starts with a dot too.
	if (asked === undefined || !isShown(asked)) return undefined;
	const home = await realpath(folder);
	const path = await realpath(join(home, asked)).catch(() => undefined);
	if (path === undefined) return undefined;
	const inHome = path === home || path.startsWith(home + sep);
	const real = inHome ? relative(home, path) : path;
	if (!isShown(real)) return undefined;
	const isPreview = real.startsWith(`previews${sep}`);

	const found = await stat(path);
	if (found.isDirectory()) {
		// Relative links resolve only under the slash.
		if (!pathname.endsWith('/')) return redirect(`${pathname}/`);
		const entries = await readdir(path, { withFileTypes: true });
		if (isPreview && entries.some(({ name }) => name === 'index.html'))
			return redirect(`${pathname}index.html`);
		const names = entries
			.filter(({ name }) => isShown(name))
			.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
			.sort((a, b) => a.localeCompare(b));
		return page(
			asked || basename(home),
			`<ul>${[...(asked ? ['../'] : []), ...names]
				.map((name) => {
					const href = name.split('/').map(encodeURIComponent).join('/');
					return `<li><a href="./${href}">${Bun.escapeHTML(name)}</a>`;
				})
				.join('')}</ul>`,
		);
	}
	if (!found.isFile()) return undefined;

	const file = Bun.file(path);
	if (isPreview) return new Response(file, { headers: PREVIEW_HEADERS });
	if (OPENS.test(file.type) || !(await isText(file)))
		return new Response(file, { headers: DATA_HEADERS });
	// A page's own style or script, or a program reading the file, gets its bytes.
	if (
		headers.get('sec-fetch-dest') !== 'document' ||
		file.size > MAX_LINES_BYTES
	)
		return new Response(file, {
			headers: {
				...DATA_HEADERS,
				'content-type': file.type.startsWith('text/css')
					? file.type
					: 'text/plain; charset=utf-8',
				vary: 'sec-fetch-dest',
			},
		});
	const lines = (await file.text()).replace(/\r?\n$/, '').split(/\r?\n/);
	return page(
		asked,
		`<ol>${lines
			.map((line, i) => `<li id="L${i + 1}">${Bun.escapeHTML(line)}`)
			.join('\n')}</ol>`,
	);
}

/** Whether `file` starts as text: valid UTF-8 with no NUL. */
async function isText(file: Bun.BunFile) {
	const start = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
	if (start.includes(0)) return false;
	try {
		// Streaming lets a character cut at the end of the slice pass.
		new TextDecoder('utf-8', { fatal: true }).decode(start, { stream: true });
		return true;
	} catch {
		return false;
	}
}

const page = (title: string, body: string) =>
	new Response(
		`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${Bun.escapeHTML(title)}</title>
<style>
:root { color-scheme: light dark }
body { margin: 1rem; font: 14px/1.5 ui-monospace, monospace; overflow-wrap: anywhere }
h1 { font-size: 1em }
ul { padding: 0; list-style: none; font-size: 16px; line-height: 2 }
ol { padding-left: 3.5em; white-space: pre-wrap }
li::marker { color: gray }
li:target { background: Mark; color: MarkText }
</style>
<h1>${Bun.escapeHTML(title)}</h1>
${body}`,
		{
			headers: {
				...DATA_HEADERS,
				'content-type': 'text/html; charset=utf-8',
				vary: 'sec-fetch-dest',
			},
		},
	);

const redirect = (location: string) =>
	new Response(null, { status: 302, headers: { location } });

/** A URL path as it names a file, or undefined when it is malformed. */
function decoded(path: string) {
	try {
		return decodeURIComponent(path).replace(/\/+$/, '');
	} catch {
		return undefined;
	}
}
