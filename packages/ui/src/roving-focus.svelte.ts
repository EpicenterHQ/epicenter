import type { Attachment } from 'svelte/attachments';

/** One tab stop in live DOM order. Only attached elements participate. */
export function createRovingFocus() {
	let current = $state<string>();
	let root: HTMLElement | undefined;
	let order: string[] = [];
	let focused: HTMLElement | undefined;
	const ids = new Map<HTMLElement, string>();
	let enabled = new Map<string, HTMLElement>();

	function place(node: HTMLElement) {
		const id = ids.get(node);
		// A pending button can receive pointer focus without becoming a tab stop.
		if (id === undefined || enabled.get(id) !== node) return;
		const before = current;
		current = id;
		if (before !== undefined && before !== id)
			enabled.get(before)?.setAttribute('tabindex', '-1');
		node.tabIndex = 0;
	}

	function focus(id: string) {
		const node = enabled.get(id);
		if (!node?.isConnected) return false;
		node.focus({ preventScroll: true });
		if (document.activeElement !== node) return false;
		node.scrollIntoView({ block: 'nearest' });
		return true;
	}

	function sync() {
		if (!root) return;
		const next = new Map<string, HTMLElement>();
		for (const node of root.querySelectorAll<HTMLElement>(
			'[data-roving-item]',
		)) {
			const id = ids.get(node);
			if (id === undefined) continue;
			// Hiding the whole pane must not erase its place. Only observe our own subtree.
			const hidden = node.closest('[hidden],[inert]');
			if (
				(hidden && hidden !== root && root.contains(hidden)) ||
				node.matches(':disabled,[aria-disabled=true]')
			) {
				node.tabIndex = -1;
				continue;
			}
			if (next.has(id)) throw Error('Duplicate focus item: ' + id);
			next.set(id, node);
		}
		const previous = current;
		const index = previous === undefined ? -1 : order.indexOf(previous);
		// Preserve the key across moves, then prefer a surviving neighbor on removal.
		const selected =
			previous !== undefined && next.has(previous)
				? previous
				: (order.slice(index + 1).find((id) => next.has(id)) ??
					order
						.slice(0, Math.max(0, index))
						.reverse()
						.find((id) => next.has(id)) ??
					[...next].find(([, node]) =>
						node.hasAttribute('aria-current'),
					)?.[0] ??
					next.keys().next().value);
		enabled = next;
		order = [...next.keys()];
		current = selected;
		for (const [id, node] of next) {
			const tab = id === selected ? 0 : -1;
			if (node.tabIndex !== tab) node.tabIndex = tab;
		}
		if (
			focused &&
			document.activeElement === focused &&
			!next.has(ids.get(focused) ?? '') &&
			!focused.matches('[aria-busy=true]')
		) {
			if (selected !== undefined) focus(selected);
		} else if (focused && document.activeElement !== focused) {
			const restore =
				document.activeElement === document.body && selected !== undefined;
			focused = undefined;
			if (restore) focus(selected);
		}
	}

	function move(index: number) {
		const id = order[index];
		return id !== undefined && focus(id);
	}
	const first = () => move(0);
	const last = () => move(order.length - 1);
	const next = () =>
		move(current === undefined ? 0 : order.indexOf(current) + 1);
	const previous = () =>
		move(current === undefined ? order.length - 1 : order.indexOf(current) - 1);

	const container: Attachment<HTMLElement> = (node) => {
		if (root) throw Error('A roving focus handle belongs to one container');
		root = node;
		const observer = new MutationObserver(sync);
		observer.observe(node, {
			subtree: true,
			childList: true,
			attributeFilter: [
				'disabled',
				'aria-disabled',
				'inert',
				'hidden',
				'data-roving-item',
			],
		});
		queueMicrotask(sync);

		function keydown(event: KeyboardEvent) {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				!(event.target instanceof HTMLElement) ||
				!ids.has(event.target)
			)
				return;
			const step = {
				ArrowDown: next,
				ArrowUp: previous,
				Home: first,
				End: last,
			};
			if (!Object.hasOwn(step, event.key)) return;
			event.preventDefault();
			step[event.key as keyof typeof step]();
		}
		function enter(event: FocusEvent) {
			const target = event.target;
			focused =
				target instanceof HTMLElement && ids.has(target) ? target : undefined;
			if (focused) place(focused);
		}
		function leave(event: FocusEvent) {
			if (event.relatedTarget) focused = undefined;
			else {
				const old = focused;
				// A keyed move may blur before the observer sees the new order.
				queueMicrotask(() => {
					if (old && old === focused && document.activeElement !== old) {
						if (!old.isConnected || observer.takeRecords().length) sync();
						// sync() may have already handed focus to a surviving row.
						if (old === focused && document.activeElement !== old)
							focused = undefined;
					}
				});
			}
		}
		node.addEventListener('keydown', keydown);
		node.addEventListener('focusin', enter);
		node.addEventListener('focusout', leave);
		return () => {
			observer.disconnect();
			node.removeEventListener('keydown', keydown);
			node.removeEventListener('focusin', enter);
			node.removeEventListener('focusout', leave);
			root = focused = undefined;
			current = undefined;
			enabled.clear();
			order = [];
		};
	};

	function item(id: string): Attachment<HTMLElement> {
		return (node) => {
			const old = node.getAttribute('tabindex');
			ids.set(node, id);
			node.dataset.rovingItem = '';
			function clicked() {
				place(node);
			}
			node.addEventListener('click', clicked);
			return () => {
				node.removeEventListener('click', clicked);
				ids.delete(node);
				delete node.dataset.rovingItem;
				if (old === null) node.removeAttribute('tabindex');
				else node.setAttribute('tabindex', old);
			};
		};
	}

	return {
		get current() {
			return current;
		},
		next,
		previous,
		first,
		last,
		focus,
		container,
		item,
	};
}

export type RovingFocus = ReturnType<typeof createRovingFocus>;
