/** A hash URL for an in-app screen, such as `'#/'` or `'#/t/123'`. */
export type HashHref = `#${string}`;

export type AppHref = HashHref | `/#${string}` | `/${string}/#${string}`;

/** Only a hash or a single app name followed by its hash can be a command target. */
export function isAppHref(href: string): href is AppHref {
	return href.startsWith('#') || /^\/(?:[a-z][a-z0-9-]*\/)*#/.test(href);
}

/**
 * Ensure `href` starts with `#` so `history.pushState` / `replaceState` can
 * never overwrite `location.pathname` when a caller omits `#`.
 */
export function normalizeHashHref(href: string): HashHref {
	if (href.startsWith('#')) return href as HashHref;
	return `#${href.startsWith('/') ? href : `/${href}`}`;
}

/** Build a hash URL from path segments, encoding each one: `hashHref('c', id)` → `'#/c/...'`, `hashHref()` → `'#/'`. */
export function hashHref(...segments: string[]): HashHref {
	return segments.length === 0
		? '#/'
		: `#/${segments.map(encodeURIComponent).join('/')}`;
}

/** A segment decoded, or as written when it is not valid percent-encoding. */
export function decodeSegment(segment: string): string {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

/**
 * Split a hash's path (ignoring any `?query` suffix) into decoded segments:
 * `''`, `'#/'` or `'#/?view=inbox'` -> `[]`, `'#/words/foo%2Fbar'` -> `['words', 'foo/bar']`.
 * Splits before decoding so an encoded `/` or `?` stays inside one segment.
 */
export function parseHashSegments(hash: string): string[] {
	const [beforeQuery = ''] = hash.split('?');
	const raw = beforeQuery.replace(/^#\/?/, '');
	return raw === '' ? [] : raw.split('/').map(decodeSegment);
}

/** Parse query parameters after `?` in a hash, such as `view` from `'#/?view=inbox'`. */
export function parseHashParams(hash: string): URLSearchParams {
	const queryIndex = hash.indexOf('?');
	return new URLSearchParams(
		queryIndex === -1 ? '' : hash.slice(queryIndex + 1),
	);
}

/** Leave modified clicks to the browser, including inside a palette or sheet. */
export function isPlainClick(event: MouseEvent) {
	return (
		event.button === 0 &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.shiftKey &&
		!event.altKey
	);
}
