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
import { createSubscriber } from 'svelte/reactivity';

import { activate, type Command } from './commands.js';
import { defaultKeyboard } from './keyboard.js';
import {
	type AppHref,
	type HashHref,
	hashHref,
	isPlainClick,
	normalizeHashHref,
	parseHashParams,
	parseHashSegments,
} from './route.js';

let lastHash = typeof location === 'undefined' ? '' : location.hash;
let notifyHash: (() => void) | undefined;

function syncHash() {
	if (typeof location === 'undefined' || lastHash === location.hash) return;
	defaultKeyboard.cancelChord();
	lastHash = location.hash;
	notifyHash?.();
}

const subscribeHash = createSubscriber((update) => {
	if (typeof window === 'undefined') return;
	notifyHash = update;
	window.addEventListener('hashchange', syncHash);
	window.addEventListener('popstate', syncHash);
	return () => {
		window.removeEventListener('hashchange', syncHash);
		window.removeEventListener('popstate', syncHash);
		if (notifyHash === update) notifyHash = undefined;
	};
});

if (typeof window !== 'undefined') {
	window.addEventListener('click', (event) => {
		if (event.defaultPrevented || !isPlainClick(event)) return;
		const link = (event.target as Element | null)?.closest?.('a[href^="#"]');
		if (!link || link.getAttribute('target')) return;
		event.preventDefault();
		route.go(normalizeHashHref(link.getAttribute('href') ?? '#/'));
	});
}

export const route = {
	/** The raw address hash, such as `'#/'` or `'#/?view=inbox'`, reactive to every route change. */
	get hash() {
		subscribeHash();
		return typeof location === 'undefined' ? '' : location.hash;
	},
	/** The query parameters after `?` in the hash, such as `route.params.get('view')`. */
	get params() {
		return parseHashParams(this.hash);
	},
	/** The decoded path segments the hash names, such as `['t', '2026-…']`, or `[]` for the list. */
	get segments() {
		return parseHashSegments(this.hash);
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
	/** Go to a `#` hash URL, as a link to it does. */
	go(href: HashHref) {
		history.pushState(null, '', normalizeHashHref(href));
		flushSync(syncHash);
	},
	/** Replace the current history entry with a `#` hash URL without pushing a new Back stop. */
	replace(href: HashHref) {
		history.replaceState(null, '', normalizeHashHref(href));
		flushSync(syncHash);
	},
	/** Build a hash URL from path segments, encoding each one: `route.href('c', id)` → `'#/c/...'`, `route.href()` → `'#/'`. */
	href: hashHref,
};

/** Keep hash navigation in the press so the new screen can focus its input on iOS. */
export function followCommandLink(href: AppHref) {
	if (href.startsWith('#')) route.go(normalizeHashHref(href));
	else location.assign(href);
}

export function runCommand(command: Command) {
	activate(command, followCommandLink);
}
