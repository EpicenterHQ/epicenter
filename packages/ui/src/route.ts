/** A hash URL for an in-app screen, such as `'#/'` or `'#/t/123'`. */
export type HashHref = `#${string}`;

export type AppHref = HashHref | `/#${string}` | `/${string}/#${string}`;

/** Only a hash or a mounted app path followed by its hash can be a command target. */
export function isAppHref(href: string): href is AppHref {
	return href.startsWith('#') || /^\/(?:[a-z][a-z0-9-]*\/)*#/.test(href);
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
