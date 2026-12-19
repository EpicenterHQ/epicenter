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
			collection.dataset.variant !== 'menu' &&
			!collection.closest(SECONDARY) &&
			!collection.closest(HIDDEN) &&
			isVisibleControl(collection),
	);
	return primary === collection;
}

const movement = new Map([
	['j', 'Next item'],
	['k', 'Previous item'],
	['g g', 'First item'],
	['Shift+G', 'Last item'],
]);

/** A background list must leave document scrolling to the open detail. */
export function ownsBoundary(
	collection: HTMLElement,
	target: EventTarget | null,
) {
	return (
		!collection.closest('[data-open] > .panes-side') ||
		(target instanceof Element && collection.contains(target))
	);
}

export function movementLabel(collection: HTMLElement | null, key: string) {
	if (
		!collection ||
		!collectionOwnsNavigation(collection, document.activeElement)
	)
		return;
	if (
		(key === 'g g' || key === 'Shift+G') &&
		!ownsBoundary(collection, document.activeElement)
	)
		return;
	return movement.get(key);
}
