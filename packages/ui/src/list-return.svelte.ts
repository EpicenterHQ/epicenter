import { tick } from 'svelte';

import type { RovingFocus } from './roving-focus.svelte.js';

/** WebKit can leave focus on the closed review dialog until the next paint. */
export function focusLost() {
	const active = document.activeElement;
	return (
		!active ||
		active === document.body ||
		(active instanceof HTMLDialogElement && !active.open)
	);
}

/** Restore focus once the detail pane has closed and the list has rendered.
 * A route change, or focus already claimed by another control, wins. */
export function onListReturn(
	open: () => string | undefined,
	getList: () => RovingFocus | undefined,
	fallback: () => void,
) {
	let previous: string | undefined;
	$effect(() => {
		const id = open();
		if (id !== undefined) {
			previous = id;
			return;
		}
		const closed = previous;
		previous = undefined;
		if (closed === undefined) return;
		let cancelled = false;
		void tick().then(() => {
			if (cancelled || !focusLost()) return;
			const focus = getList();
			if (focus?.focus(closed)) return;
			if (focus?.current !== undefined && focus.focus(focus.current)) return;
			fallback();
		});
		return () => {
			cancelled = true;
		};
	});
}

/** Called before a refresh changes the rows. The browser may drop focus
 * when a keyed row moves. Keep the visible row at its old height in the
 * scroller, unless the user has moved on or scrolled it out of sight. */
export function keepRowPosition(
	list: RovingFocus | undefined,
	scroller: HTMLElement | undefined,
	key: string | undefined,
) {
	const active = document.activeElement;
	if (
		!list ||
		!scroller ||
		!key ||
		!active?.matches('.row-button') ||
		!scroller.contains(active)
	)
		return;
	const bounds = scroller.getBoundingClientRect();
	const row = active.getBoundingClientRect();
	if (row.bottom <= bounds.top || row.top >= bounds.bottom) return;
	const offset = row.top - bounds.top;
	void tick().then(() => {
		if (!scroller.isConnected) return;
		if (document.activeElement !== active && (!focusLost() || !list.focus(key)))
			return;
		const focused = document.activeElement;
		if (!focused || !scroller.contains(focused)) return;
		scroller.scrollTop +=
			focused.getBoundingClientRect().top -
			scroller.getBoundingClientRect().top -
			offset;
	});
}
