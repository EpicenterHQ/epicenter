import { getContext, setContext } from 'svelte';

import { followLink } from './commands.js';
import type { AppHref } from './route.js';

const key = Symbol('command-link');
type Follow = (href: AppHref) => void;

/** Set once during layout initialization. Ordinary anchors stay native. */
export function setCommandLinkHandler(follow: Follow) {
	setContext(key, follow);
}

export function getCommandLinkHandler(): Follow {
	return getContext<Follow | undefined>(key) ?? followLink;
}
