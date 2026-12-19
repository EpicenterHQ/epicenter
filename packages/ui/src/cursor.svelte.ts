// Svelte reads pre-change state in effect cleanup. Count with a plain
// number so a departing item never overwrites the next item's claim.
function presence() {
	let count = 0;
	let shown = $state(false);
	return {
		get shown() {
			return shown;
		},
		claim() {
			count++;
			shown = true;
			return () => {
				count--;
				shown = count > 0;
			};
		},
	};
}

/**
 * Shared roving keyboard cursor state for collections (`List` and `Feed`).
 *
 * Tracks whether a mounted item holds the current cursor value (so the collection
 * stays one Tab stop when a cursor item is mounted, or falls back when not), whether
 * focus is currently inside the collection, and whether the user has visited it yet
 * (so the cursor ring stays hidden until visited or moved programmatically).
 */
export function createCursor(options: {
	getContainer: () => HTMLElement | null;
	cursor: string | undefined;
	scrollTarget: (
		container: HTMLElement,
	) => { focusEl: HTMLElement; scroll?: () => void } | null;
}) {
	const mountedCursor = presence();
	const current = presence();
	let visited = $state(false);
	let inside = false;

	let previous: string | undefined;
	let first = true;
	$effect(() => {
		const value = options.cursor;
		const container = options.getContainer();
		if (!container) return;
		if (first) {
			first = false;
			previous = value;
			return;
		}
		if (value === previous) return;
		previous = value;
		visited = true;
		const target = options.scrollTarget(container);
		if (!target) return;
		if (target.scroll) {
			target.scroll();
		} else {
			target.focusEl.scrollIntoView({ block: 'nearest' });
		}
		const active = document.activeElement;
		if (
			inside &&
			(active === document.body ||
				active === null ||
				container.contains(active))
		) {
			target.focusEl.focus({ preventScroll: Boolean(target.scroll) });
		}
	});

	return {
		get visited() {
			return visited;
		},
		/** The cursor wins, then the current row, then all items until one takes focus. */
		item(value: () => string | undefined, isCurrent?: () => boolean) {
			const active = $derived(
				options.cursor !== undefined && value() === options.cursor,
			);
			$effect(() => {
				if (active) return mountedCursor.claim();
			});
			if (isCurrent) {
				$effect(() => {
					if (isCurrent()) return current.claim();
				});
			}
			return {
				get active() {
					return active;
				},
				get tabindex() {
					return active ||
						(!mountedCursor.shown && (isCurrent?.() || !current.shown))
						? 0
						: -1;
				},
				place() {
					const next = value();
					if (next !== undefined && next !== options.cursor)
						options.cursor = next;
				},
			};
		},
		onfocusin() {
			inside = true;
			visited = true;
		},
		onfocusout(event: FocusEvent & { currentTarget: HTMLElement }) {
			// Leaving for somewhere else ends it; a focused item taken out of the page does not.
			const to = event.relatedTarget as Node | null;
			if (
				(to && !event.currentTarget.contains(to)) ||
				(!to && (event.target as Node).isConnected)
			) {
				inside = false;
			}
		},
	};
}

export type Cursor = ReturnType<typeof createCursor>;
