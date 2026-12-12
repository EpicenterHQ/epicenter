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
	getCursor: () => string | undefined;
	scrollTarget: (
		container: HTMLElement,
	) => { focusEl: HTMLElement; scroll?: () => void } | null;
}) {
	// Plain, not state: an item uncounts itself in an effect's teardown, where Svelte reads state as it was.
	let matches = 0;
	let cursorShown = $state(false);
	let visited = $state(false);
	let inside = false;

	let previous: string | undefined;
	let first = true;
	$effect(() => {
		const value = options.getCursor();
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
		get cursorShown() {
			return cursorShown;
		},
		get visited() {
			return visited;
		},
		claim() {
			matches++;
			cursorShown = true;
			return () => {
				matches--;
				cursorShown = matches > 0;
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
