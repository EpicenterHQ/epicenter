<!--
	A list of rows: a conversation list, a sidebar's links, a word list. Rows are 40 high in body text;
	`compact` makes them 36 high in small text, for a sidebar's links.

	Every list keeps the keyboard's place, its `cursor`: the value of one row, which a row without a `value`
	makes up for itself. Focus says which pane you are in; the cursor says which row of this list. The list is
	one Tab stop, landing on the cursor, or on the open row before there is one; focusing or clicking a row's
	button makes it the cursor; the arrow keys, Home and End move it. When the cursor moves while focus is in the
	list, focus goes with it; while focus is elsewhere, such as a reader beside the list, focus stays there and
	the cursor's ring is faint. The ring shows only once you have been in the list, or the app has moved the
	cursor: a list nobody has touched shows none. Bind `cursor` to set or read it, as Mail's j and k do.

	`detail` names where every row's detail sits: `under` its title, or `beside` it on one dense line with a
	hairline between rows, dropping to under when the pane is narrow. With `narrow="wrap"`, a narrow pane keeps
	the title's column beside the detail and lets the detail take two lines, for a list whose title is a short
	column, such as a time, and whose words are how you find a row. A row's five places are in Row.svelte.
	`bind:ticked`, a set of row values, turns ticking on: each row draws a tick box, x ticks the row the
	keyboard is on, a shift-click ticks a range, and Escape unticks everything. `more` is the foot that loads
	more rows. A `ListLabel` among the rows is a heading the arrow keys cross.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { setContext } from 'svelte';
	import { listContextKey, type ListContext } from './list-context.js';
	import { useKeyboard } from './keyboard.svelte.js';
	import { tick, tickKey as keyTicks } from './ticking.js';
	import Button from './Button.svelte';
	import Spinner from './Spinner.svelte';

	let {
		compact = false,
		cursor = $bindable(),
		detail,
		narrow = 'under',
		ticked = $bindable(),
		label,
		more,
		children,
		onkeydown,
		onfocusin,
		onfocusout,
		...rest
	}: Omit<HTMLAttributes<HTMLUListElement>, 'class'> & (
		| {
				/** Where each row's detail sits: under its title, or beside it, dropping to under in a narrow pane. */
				detail?: 'under';
				narrow?: never;
		  }
		| {
				detail: 'beside';
				/**
				 * In a narrow pane, the detail drops `under` the title (the default), or the columns stay and the
				 * detail `wrap`s onto a second line.
				 */
				narrow?: 'under' | 'wrap';
		  }
	) & {
		/** Rows 36 high in small text, for a sidebar's links. */
		compact?: boolean;
		/** The `value` of the row the keyboard is on. */
		cursor?: string;
		/** The values of the ticked rows. Binding it turns ticking on; the set is replaced, never changed in place. */
		ticked?: ReadonlySet<string>;
		/** The list's name to a screen reader. */
		label?: string;
		/** The foot that loads more rows. */
		more?: { label?: string; busy?: boolean; onclick: () => void };
		children?: Snippet;
	} = $props();

	let ul = $state<HTMLUListElement | null>(null);
	// Whether a mounted row carries the cursor's value. With none, every row is a Tab stop, so the list is never
	// unreachable. The count is a plain number: a row uncounts itself in an effect's teardown, where Svelte reads
	// state as it was before the change, so a reactive count lost the new row's claim whenever the cursor moved up.
	let matches = 0;
	let cursorShown = $state(false);
	// The same for the open row, which is the Tab stop until there is a cursor.
	let opens = 0;
	let openShown = $state(false);
	// Focus has been in the list, or the app has moved its cursor. Until then the cursor draws no ring.
	let visited = $state(false);
	// Focus was in this list when it last moved. It outlives a focused row being removed, as an archived message is,
	// when focus falls to the page and the list should still take it back.
	let inside = false;

	// The row last ticked by hand, which a shift-click reaches from.
	let anchor: string | undefined;
	// The rows that can be ticked, in the order they are shown.
	const tickable = () => [...(ul?.querySelectorAll<HTMLElement>(':scope > [data-tickable]') ?? [])].map((row) => row.dataset.value ?? '');

	// Rows read the spacing and the cursor from here, so a list is compact or not, and has one cursor, as a whole.
	setContext<ListContext>(listContextKey, {
		get compact() { return compact; },
		get cursor() { return cursor; },
		set cursor(value) { if (value !== cursor) cursor = value; },
		get cursorShown() { return cursorShown; },
		get detail() { return detail; },
		get ticking() { return ticked !== undefined; },
		isTicked(value) { return ticked?.has(value) ?? false; },
		tick(value, shift) {
			if (!ticked) return;
			const next = tick({ ticked, anchor }, value, tickable(), shift);
			ticked = next.ticked;
			anchor = next.anchor;
		},
		claim() {
			matches++;
			cursorShown = true;
			return () => {
				matches--;
				cursorShown = matches > 0;
			};
		},
		get openShown() { return openShown; },
		claimOpen() {
			opens++;
			openShown = true;
			return () => {
				opens--;
				openShown = opens > 0;
			};
		},
	});

	/**
	 * x ticks or unticks the row the keyboard is on, and Escape unticks everything.
	 * Answers whether the key was the list's, so an Escape with nothing ticked stays available to layers below.
	 */
	function tickKey(key: string) {
		if (!ticked) return false;
		const next = keyTicks({ ticked, anchor }, key, cursor, tickable());
		if (!next) return false;
		ticked = next.ticked;
		anchor = next.anchor;
		return true;
	}

	// When ticking is enabled, x and Escape work from anywhere on the screen (below any open view's Esc).
	useKeyboard(
		() =>
			ticked !== undefined && {
				x: (event) => {
					if (event.target instanceof Node && ul?.contains(event.target)) return false;
					return tickKey('x');
				},
				Escape: (event) => {
					if (event.target instanceof Node && ul?.contains(event.target)) return false;
					return tickKey('Escape');
				},
			},
		{ lane: 'screen' },
	);

	// Only a move of the cursor scrolls: rows loading below must never pull the list back to it.
	let previous: string | undefined;
	let first = true;
	$effect(() => {
		const value = cursor;
		if (!ul) return;
		if (first) { first = false; previous = value; return; }
		if (value === previous) return;
		previous = value;
		visited = true;
		const button = ul.querySelector<HTMLElement>(':scope > [data-cursor] > .row-button');
		if (!button) return;
		button.scrollIntoView({ block: 'nearest' });
		const active = document.activeElement;
		if (inside && (active === document.body || active === null || ul.contains(active))) button.focus();
	});

	function move(event: KeyboardEvent & { currentTarget: HTMLUListElement }) {
		onkeydown?.(event);
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const target = event.target as HTMLElement;
		if ((event.key === 'Escape' || target.matches('.row-button')) && tickKey(event.key)) {
			event.preventDefault();
			return;
		}
		if (!target.matches('.row-button')) return;
		// A row that is switched off is passed over; the row the keyboard is on stays, to step from.
		const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(':scope > [data-value]')]
			.filter((row) => row === target.parentElement || !row.querySelector(':scope > .row-button:is(:disabled, [aria-disabled="true"])'));
		if (!rows.length) return;
		const here = rows.indexOf(target.parentElement as HTMLElement);
		const to = { ArrowDown: here + 1, ArrowUp: here - 1, Home: 0, End: rows.length - 1 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
		cursor = next?.dataset.value;
	}
</script>

<ul
	bind:this={ul}
	data-slot="list"
	data-compact={compact ? '' : undefined}
	data-detail={detail}
	data-narrow={detail === 'beside' && narrow === 'wrap' ? 'wrap' : undefined}
	data-visited={visited ? '' : undefined}
	aria-label={label}
	class="list"
	onkeydown={move}
	onfocusin={(event) => { inside = true; visited = true; onfocusin?.(event); }}
	onfocusout={(event) => {
		// Leaving for somewhere else ends it; a focused row taken out of the page does not.
		const to = event.relatedTarget as Node | null;
		if ((to && !event.currentTarget.contains(to)) || (!to && (event.target as Node).isConnected)) inside = false;
		onfocusout?.(event);
	}}
	{...rest}
>
	{@render children?.()}
	{#if more}
		<li class="list-more">
			<Button variant="plain" disabled={more.busy} onclick={more.onclick}>
				{#if more.busy}<Spinner aria-hidden="true" role="presentation" />{/if}
				{more.label ?? 'Show more'}
			</Button>
		</li>
	{/if}
</ul>
