/** A hash URL for an in-app screen, such as `'#/'` or `'#/t/123'`. */
export type HashHref = `#${string}`;

/**
 * Ensure `href` starts with `#` so `history.pushState` / `replaceState` can
 * never overwrite `location.pathname` when a caller omits `#`.
 */
export function normalizeHashHref(href: string): HashHref {
	if (href.startsWith('#')) return href as HashHref;
	return `#${href.startsWith('/') ? href : `/${href}`}`;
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
 * Split a hash into decoded path segments: `''` or `'#/'` -> `[]`,
 * `'#/words/foo%2Fbar'` -> `['words', 'foo/bar']`.
 * Splits before decoding so an encoded `/` stays inside one segment.
 */
export function parseHashSegments(hash: string): string[] {
	const raw = hash.replace(/^#\/?/, '');
	return raw === '' ? [] : raw.split('/').map(decodeSegment);
}
