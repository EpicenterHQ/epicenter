/**
 * Where a screen is, read from the address's hash: `#/` is the list and `#/t/<id>` a thing in it.
 * `route.segments` is the decoded segments of the hash (`[]` at `#/`, `['words', '你好']` at
 * `#/words/%E4%BD%A0%E5%A5%BD`), split before decoding so an id holding `/` or `?` survives as one
 * segment. `route.path` joins them with `/`. A link to a screen is a plain `href="#/…"`.
 *
 * A press on such a link changes the screen inside the press itself, because an iPhone raises its
 * keyboard only for a focus made during a tap: a new note's box can then take focus as it appears.
 */
import { flushSync } from 'svelte';
import { parseHashSegments } from './route.js';

let hash = $state(location.hash);

window.addEventListener('hashchange', () => (hash = location.hash));
window.addEventListener('click', (event) => {
	if (
		event.defaultPrevented ||
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey
	)
		return;
	const link = (event.target as Element | null)?.closest?.('a[href^="#"]');
	if (!link || link.getAttribute('target')) return;
	event.preventDefault();
	route.go(link.getAttribute('href') ?? '#/');
});

export const route = {
	/** The decoded path segments the hash names, such as `['t', '2026-…']`, or `[]` for the list. */
	get segments() {
		return parseHashSegments(hash);
	},
	/** The path the hash names, such as `t/2026-…`, or `''` for the list. */
	get path() {
		return this.segments.join('/');
	},
	/** The id after `prefix/`, such as `route.under('t')`, or undefined on any other screen. */
	under(prefix: string) {
		const path = this.path;
		return path.startsWith(`${prefix}/`)
			? path.slice(prefix.length + 1)
			: undefined;
	},
	/** Go to `href`, as a link to it does. */
	go(href: string) {
		history.pushState(null, '', href);
		flushSync(() => (hash = location.hash));
	},
	/** Replace the current history entry with `href` without pushing a new Back stop. */
	replace(href: string) {
		history.replaceState(null, '', href);
		flushSync(() => (hash = location.hash));
	},
	/** The link to an id under `prefix`. */
	href: (prefix: string, id: string) => `#/${prefix}/${encodeURIComponent(id)}`,
};
