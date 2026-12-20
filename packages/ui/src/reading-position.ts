/** One thread's scroll position. No rendering depends on these measurements. */
export function createReadingPosition() {
	let box: HTMLElement;
	let follow = true;
	let followingEnd: Element | null = null;
	let entries: HTMLElement;
	let held: { item: Element; top: number } | undefined;

	function scrolled() {
		// If the reader moves while older history is in flight, keep the new position.
		if (held && held.item === entries.firstElementChild)
			held.top = offset(held.item);
		follow = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
	}

	function followLatest() {
		held = undefined;
		follow = true;
		followingEnd = entries.lastElementChild;
		box.scrollTop = box.scrollHeight;
	}

	function offset(item: Element) {
		return item.getBoundingClientRect().top - box.getBoundingClientRect().top;
	}

	function reveal(
		target: HTMLElement,
		options?: { ifLast?: boolean; fromTop?: boolean },
	) {
		if (!entries.contains(target)) return;
		if (options?.ifLast && !entries.lastElementChild?.contains(target)) {
			followLatest();
			return;
		}
		held = undefined;
		followingEnd = null;
		box.scrollTop = options?.fromTop ? 0 : box.scrollTop + offset(target);
		// Settle even when we were already at the requested position and no scroll event fires.
		scrolled();
	}

	function hold() {
		const item = entries.firstElementChild;
		if (item) held = { item, top: offset(item) };
	}

	function watch(content: HTMLElement) {
		// The content can mount before Svelte binds a ref on its parent.
		box = content.parentElement!;
		entries = content;
		const observer = new ResizeObserver(() => {
			// Restore the same item after a prepend. An append or viewport resize alone
			// must not consume the pending anchor while history is still loading.
			if (held && !content.contains(held.item)) held = undefined;
			if (held && held.item !== content.firstElementChild) {
				box.scrollTop += offset(held.item) - held.top;
				held = undefined;
				scrolled();
			} else if (follow) {
				const last = content.lastElementChild;
				if (last !== followingEnd) followingEnd = null;
				if (
					last?.matches('[data-slot="message"][data-variant="prose"]') &&
					!followingEnd
				) {
					// The browser clamps short replies to the bottom. Once the first
					// line reaches the top, let the rest grow below the viewport.
					box.scrollTop += Math.max(0, offset(last));
				} else {
					box.scrollTop = box.scrollHeight;
				}
			}
		});
		observer.observe(content);
		observer.observe(box);
		return () => observer.disconnect();
	}

	return { watch, scrolled, hold, reveal, followLatest };
}
