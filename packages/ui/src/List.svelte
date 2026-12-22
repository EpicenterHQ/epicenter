<!--
	A list of rows: a conversation list, a sidebar's navigation, a triage table.
	Four mutually exclusive `variant`s:
	- `'default'`: 40px rows in body text with optional detail underneath.
	- `'grouped'`: stacked rows sharing a surface between list headings.
	- `'menu'`: small-text navigation/menu rows (sidebars, popovers, command switchers).
	- `'table'`: 1-line columnar rows with hairlines, stacked when narrow unless narrow="wrap" keeps the columns.

	Every list keeps the keyboard's place, its `cursor`: the value of one row, which a row without a `value`
	makes up for itself. Focus says which pane you are in; the cursor says which row of this list. The list is
	one Tab stop, landing on the cursor, or on the current row before there is one; focusing or clicking a row's
	button makes it the cursor; the arrow keys, Home and End move it. Bind `cursor` to set or read it, as
	Mail's j and k do. `bind:ticked` turns ticking on (x, shift-click, Escape). `more` loads more rows.
-->
<script lang="ts">
	import { onDestroy, onMount, setContext, type Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	import Button, { type Load } from './Button.svelte';
	import { createCursor } from './cursor.svelte.js';
	import { defaultKeyboard } from './keyboard.js';
	import { useKeyboard } from './keyboard.svelte.js';
	import {
		type ListContext,
		listContextKey,
		type ListVariant,
	} from './list-context.js';
	import {
		collectionOwnsNavigation,
		movementLabel,
		ownsBoundary,
	} from './list-navigation.js';
	import { tick, tickKey as keyTicks, type Ticks } from './ticking.js';

	onMount(defaultKeyboard.listen);

	let {
		variant = 'default',
		narrow,
		density,
		cursor = $bindable(),
		ticked = $bindable(),
		label,
		more,
		children,
		onkeydown,
		onfocusin,
		onfocusout,
		...rest
	}: Omit<HTMLAttributes<HTMLUListElement>, 'class'> &
		(
			| { variant?: 'default' | 'grouped'; narrow?: never; density?: 'roomy' }
			| { variant: 'menu'; narrow?: never; density?: never }
			| { variant: 'table'; density?: never; narrow?: 'under' | 'wrap' }
		) & {
			/** The `value` of the row the keyboard is on. */
			cursor?: string;
			/** The values of the ticked rows. Binding it turns ticking on; the set is replaced, never changed in place. */
			ticked?: ReadonlySet<string>;
			/** The list's name to a screen reader. */
			label?: string;
			/** The foot that loads more rows. */
			more?: Load;
			children?: Snippet;
		} = $props();

	let ul = $state<HTMLUListElement | null>(null);
	/** Focus a mounted row by value. A hidden pane or missing row leaves focus alone. */
	export function focusRow(value: string): boolean {
		const button = ul?.querySelector<HTMLElement>(
			`:scope > [data-value="${CSS.escape(value)}"] > .row-button`,
		);
		return focusButton(button);
	}

	function focusButton(button: HTMLElement | null | undefined) {
		if (!button || button.matches(':disabled, [aria-disabled="true"]'))
			return false;
		button.focus();
		return button.ownerDocument.activeElement === button;
	}

	// A toolbar can remove the cursor while it owns focus. Remember the
	// last order containing that ID so j/k can resume without moving focus.
	let order: string[] = [];
	$effect(() => {
		const list = ul;
		const value = cursor;
		order = [];
		if (!list || value === undefined) return;
		const remember = () => {
			const ids = Array.from(
				list.querySelectorAll<HTMLElement>(':scope > [data-value]'),
				(row) => row.dataset.value!,
			);
			if (ids.includes(value)) order = ids;
		};
		remember();
		const observer = new MutationObserver(remember);
		observer.observe(list, { childList: true });
		return () => observer.disconnect();
	});

	// Browsers disagree on whether a disappearing button sends focusout.
	// Watch only the focused row, and defer to any focus chosen by the app.
	let watcher: MutationObserver | undefined;
	onDestroy(() => watcher?.disconnect());

	function leaveRow(event: FocusEvent) {
		// Native blur can fire before the button has actually been detached.
		const target = event.target;
		const previous = watcher;
		if (event.relatedTarget) previous?.disconnect();
		else
			queueMicrotask(() => {
				if (
					target instanceof HTMLElement &&
					target.isConnected &&
					!target.matches(':disabled, [aria-disabled="true"]')
				)
					previous?.disconnect();
			});
	}

	function watchFocus(target: EventTarget | null) {
		watcher?.disconnect();
		if (
			!ul ||
			!(target instanceof HTMLElement) ||
			!target.matches('.row-button')
		)
			return;
		const row = target.parentElement;
		if (row?.parentElement !== ul) return;
		const list = ul;
		let position = Array.from(list.children).indexOf(row);
		watcher = new MutationObserver(() => {
			if (
				list.contains(target) &&
				!target.matches(
					':disabled, a[aria-disabled="true"]:not([aria-busy="true"])',
				)
			) {
				position = Array.from(list.children).indexOf(row);
				return;
			}
			watcher?.disconnect();
			if (
				!list.isConnected ||
				(document.activeElement !== document.body &&
					document.activeElement !== target)
			)
				return;
			if (cursor !== undefined && focusRow(cursor)) return;
			// Prefer the row that took this slot, then work backwards at the end.
			const rows = Array.from(list.children);
			for (const child of [
				...rows.slice(position),
				...rows.slice(0, position).reverse(),
			]) {
				if (
					focusButton(child.querySelector<HTMLElement>(':scope > .row-button'))
				)
					return;
			}
		});
		watcher.observe(list, { childList: true });
		watcher.observe(target, {
			attributes: true,
			attributeFilter: ['disabled', 'aria-disabled', 'aria-busy'],
		});
	}

	const roving = createCursor({
		getContainer: () => ul,
		get cursor() {
			return cursor;
		},
		set cursor(value) {
			cursor = value;
		},
		scrollTarget(container) {
			const button = container.querySelector<HTMLElement>(
				':scope > [data-cursor] > .row-button',
			);
			return button ? { focusEl: button } : null;
		},
	});

	// The row last ticked by hand, which a shift-click reaches from.
	let anchor: string | undefined;
	// The rows that can be ticked, in the order they are shown.
	const tickable = () =>
		[
			...(ul?.querySelectorAll<HTMLElement>(':scope > [data-tickable]') ?? []),
		].map((row) => row.dataset.value ?? '');

	// A new selection session must not inherit the previous range.
	$effect.pre(() => {
		if (!ticked?.size) anchor = undefined;
	});

	function applyTicks(next: Ticks | undefined) {
		if (!next) return false;
		ticked = next.ticked;
		anchor = next.anchor;
		return true;
	}

	/** Activate a row as if its checkbox were pressed, including Shift ranges. */
	export function toggleTick(value: string, shift = false) {
		if (!ticked) return false;
		const order = tickable();
		if (!order.includes(value)) return false;
		return applyTicks(tick({ ticked, anchor }, value, order, shift));
	}

	setContext<ListContext>(listContextKey, {
		get variant(): ListVariant {
			return variant;
		},
		roving,
		get ticking() {
			return ticked !== undefined;
		},
		isTicked(value) {
			return ticked?.has(value) ?? false;
		},
		tick: toggleTick,
	});

	/**
	 * x ticks or unticks the row the keyboard is on, and Escape unticks everything.
	 * Answers whether the key was the list's, so an Escape with nothing ticked stays available to layers below.
	 */
	function tickKey(key: string) {
		if (!ticked) return false;
		return applyTicks(keyTicks({ ticked, anchor }, key, cursor, tickable()));
	}

	// When ticking is enabled, x and Escape live on the centralized keyboard stack (screen lane,
	// below any open view's Esc such as Mail's open email). Yield when focus is inside another
	// tickable List, or on a nested control inside a row (for x).
	useKeyboard(
		() =>
			ticked !== undefined && {
				x: (event) => {
					const target = event.target;
					if (target instanceof Element) {
						const host = target.closest('[data-slot="list"][data-ticking]');
						if (host && host !== ul) return false;
						if (ul?.contains(target) && !target.matches('.row-button'))
							return false;
					}
					return tickKey('x');
				},
				Escape: (event) => {
					const target = event.target;
					if (target instanceof Element) {
						const host = target.closest('[data-slot="list"][data-ticking]');
						if (host && host !== ul) return false;
					}
					return tickKey('Escape');
				},
			},
		{
			lane: 'screen',
			describe: (key) =>
				ul && collectionOwnsNavigation(ul, document.activeElement)
					? key === 'x'
						? 'Toggle selection'
						: ticked?.size
							? 'Clear selection'
							: undefined
					: undefined,
		},
	);

	/**
	 * Read a mounted row value without moving focus. Steps stop at the ends.
	 * Before removing a row, ask for its replacement (next, then previous).
	 */
	export function rowAt(
		step: 'first' | 'previous' | 'next' | 'last' | 'replacement',
		from: string | undefined = cursor,
	): string | undefined {
		if (!ul) return;
		const buttons = [
			...ul.querySelectorAll<HTMLElement>(
				':scope > [data-value] > .row-button',
			),
		];
		const here =
			from === undefined
				? -1
				: buttons.findIndex(
						(button) => button.parentElement?.dataset.value === from,
					);
		function seek(start: number, by: 1 | -1) {
			for (let i = start; i >= 0 && i < buttons.length; i += by) {
				const button = buttons[i];
				if (button && !button.matches(':disabled, [aria-disabled="true"]'))
					return button.parentElement?.dataset.value;
			}
		}
		if (
			here < 0 &&
			from !== undefined &&
			from === cursor &&
			step !== 'first' &&
			step !== 'last'
		) {
			const gap = order.indexOf(from);
			if (gap >= 0) {
				const enabled = new Set(
					buttons
						.filter(
							(button) => !button.matches(':disabled, [aria-disabled="true"]'),
						)
						.map((button) => button.parentElement?.dataset.value),
				);
				const after = order.slice(gap + 1).find((id) => enabled.has(id));
				const before = order
					.slice(0, gap)
					.reverse()
					.find((id) => enabled.has(id));
				if (before !== undefined || after !== undefined)
					return step === 'previous' ? (before ?? after) : (after ?? before);
			}
		}
		switch (step) {
			case 'first':
				return seek(0, 1);
			case 'last':
				return seek(buttons.length - 1, -1);
			case 'next':
				return seek(here + 1, 1) ?? seek(here, -1);
			case 'previous':
				return here < 0
					? seek(buttons.length - 1, -1)
					: (seek(here - 1, -1) ?? seek(here, 1));
			case 'replacement':
				return here < 0 ? undefined : (seek(here + 1, 1) ?? seek(here - 1, -1));
		}
	}

	// Collection shortcuts yield to screen/view actions, typing and the active overlay scope.
	useKeyboard(
		{
			'g g': (event) => moveCursor('first', event),
			'Shift+G': (event) => moveCursor('last', event),
			j: (event) => moveCursor('next', event),
			k: (event) => moveCursor('previous', event),
		},
		{ lane: 'collection', describe: (key) => movementLabel(ul, key) },
	);

	function moveCursor(
		step: 'first' | 'last' | 'next' | 'previous',
		event: KeyboardEvent,
	) {
		if (!ul || !collectionOwnsNavigation(ul, event.target)) return false;
		const target = event.target;
		if ((step === 'first' || step === 'last') && !ownsBoundary(ul, target))
			return false;
		if (
			target instanceof Element &&
			ul.contains(target) &&
			!target.matches('.row-button')
		)
			return false;
		const next = rowAt(step);
		if (next === undefined) return false;
		cursor = next;
		// Also visit an already-current boundary row and make Enter work immediately
		// when navigation began with focus outside the list.
		focusRow(next);
		return true;
	}

	function move(event: KeyboardEvent & { currentTarget: HTMLUListElement }) {
		onkeydown?.(event);
		if (
			event.defaultPrevented ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		)
			return;
		const step = (
			{
				ArrowDown: 'next',
				ArrowUp: 'previous',
				Home: 'first',
				End: 'last',
			} as const
		)[event.key];
		const target = event.target as HTMLElement;
		if (
			!step ||
			!target.matches('.row-button') ||
			target.parentElement?.parentElement !== ul
		)
			return;
		event.preventDefault();
		cursor = rowAt(step, target.parentElement.dataset.value);
	}
</script>

<ul
	bind:this={ul}
	data-slot="list"
	data-density={density}
	data-narrow={variant === 'table' && narrow === 'wrap' ? 'wrap' : undefined}
	data-variant={variant === 'default' ? undefined : variant}
	data-ticking={ticked !== undefined ? '' : undefined}
	data-visited={roving.visited ? '' : undefined}
	aria-label={label}
	class="list"
	onkeydown={move}
	onfocusin={(event) => {
		watchFocus(event.target);
		roving.onfocusin();
		onfocusin?.(event);
	}}
	onfocusout={(event) => {
		leaveRow(event);
		roving.onfocusout(event);
		onfocusout?.(event);
	}}
	{...rest}
>
	{@render children?.()}
	{#if more}
		<li class="list-more">
			<Button variant="ghost" pending={more.busy} onclick={more.onclick}>
				{more.label ?? 'Show more'}
			</Button>
		</li>
	{/if}
</ul>
