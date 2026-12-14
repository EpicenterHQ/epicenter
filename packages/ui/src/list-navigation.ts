import { isVisibleControl } from './keyboard.js';

const HIDDEN = 'dialog:not([open]), [inert], [aria-hidden="true"]';
const SECONDARY = 'nav, aside, [data-slot="sidebar"] > .sidebar-column';
const COLLECTION = '[data-slot="list"], [data-slot="feed"]';

/** Choose one collection without giving a sidebar or a hidden pane the screen's keys. */
export function collectionOwnsNavigation(
	collection: HTMLElement,
	target: EventTarget | null,
): boolean {
	if (!isVisibleControl(collection) || collection.closest(HIDDEN)) return false;
	const focused = target instanceof Element ? target.closest(COLLECTION) : null;
	if (focused) return focused === collection;
	// Navigation menus opt in through focus. The first visible content collection owns
	// unfocused navigation, independently of the order components register shortcuts.
	const primary = [
		...collection.ownerDocument.querySelectorAll<HTMLElement>(COLLECTION),
	].find(
		(collection) =>
			collection.dataset.variant !== 'nav' &&
			!collection.closest(SECONDARY) &&
			!collection.closest(HIDDEN) &&
			isVisibleControl(collection),
	);
	return primary === collection;
}
