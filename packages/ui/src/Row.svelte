<!--
	One row of a List: the shared bare RowButton (a link with `href`, else a button), with `lead` and `trail`
	beside it. The row is one shape: open, ticked and the keyboard's place paint the whole row, tick box
	and menu included, never only the button; unread makes its words bold.
	`lead` holds a tick box before it and `trail` a menu or pin after it, outside the button.
	A `value` names the row to its List's cursor (see List.svelte); without one, the row makes one up, so every
	list keeps the keyboard's place.

	A row has four places, and the app fills them without laying them out: `start` (an avatar, or the one
	control a row may hold, such as a Done box), the title (its children), `corner` (a time, a count, a pill)
	and `detail` (one more line). The List's `detail` says whether the detail sits under the title or beside
	it. The whole row is the press target; a control in `start` sits above it, because a button cannot live
	inside a link. In a List that ticks, the row draws its tick box in `start` unless `tickable` is false.
	`class`, `itemClass`, `lead` and `trail` are the old way, kept until every app has moved.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLLiAttributes } from 'svelte/elements';
	import RowButton, { type RowButtonProps } from './RowButton.svelte';
	import Checkbox from './Checkbox.svelte';
	import { getContext } from 'svelte';
	import { cn } from './utils.ts';
	import { listContextKey, type ListContext } from './list-context.ts';

	let {
		open = false,
		value,
		ticked = false,
		unread = false,
		lead,
		trail,
		start,
		corner,
		detail,
		tickable = true,
		children,
		class: className,
		itemClass,
		item,
		ref = $bindable(null),
		...rest
	}: Omit<RowButtonProps, 'variant'> & {
		/** The one shown now: the open chat, the current view or tab. */
		open?: boolean;
		/** Names this row to its List's cursor and its ticks. Without one the row makes one up. */
		value?: string;
		/** Picked for a bulk action with the tick box in `lead`. */
		ticked?: boolean;
		unread?: boolean;
		lead?: Snippet;
		trail?: Snippet;
		/** Before the title: an avatar, or the one control a row may hold. */
		start?: Snippet;
		/** The top-right corner: a time, a count, a pill. */
		corner?: string | Snippet;
		/** One more line, under the title or beside it as the List says. */
		detail?: string | Snippet;
		/** In a List that ticks, whether this row has a tick box. */
		tickable?: boolean;
		children?: Snippet;
		/** Layout of the row's item, outside the button. */
		itemClass?: string;
		/** Attributes for the row's item, such as a test id or drag handlers. */
		item?: HTMLLiAttributes;
	} = $props();

	const list = getContext<ListContext | undefined>(listContextKey);
	const compact = $derived(list?.density === 'compact');
	const id = $props.id();
	// Every row in a List has a place the keyboard can be on: its value, or one of its own.
	const spot = $derived(value ?? id);
	const keyed = list !== undefined;
	const cursor = $derived(keyed && list?.cursor === spot);
	// The row uses the four places once it fills one, or its List names an arrangement or ticks.
	const placed = $derived(start !== undefined || corner !== undefined || detail !== undefined || list?.detail !== undefined || (list?.ticking ?? false));
	const ticks = $derived(keyed && value !== undefined && tickable && (list?.ticking ?? false));
	const isTicked = $derived(ticks && value !== undefined ? (list?.isTicked(value) ?? false) : ticked);
	// A click on the tick box with Shift held reaches from the row last ticked. The box reports only its new state.
	let shift = false;

	$effect(() => {
		if (cursor) return list?.claim();
	});
	$effect(() => {
		if (open) return list?.claimOpen();
	});
	// The list's one Tab stop: the cursor's row; before there is one, the open row; with neither, every row.
	const stop = $derived(cursor || (!list?.cursorShown && (open || !list?.openShown)));

	// Focusing or clicking the row's button names it the cursor; its tick box and menu do not. Safari focuses no
	// link or button on a click, so a click counts as well as focus.
	function place(event: Event) {
		if (list && ref?.contains(event.target as Node)) list.cursor = spot;
	}
</script>

<li
	data-slot="row"
	data-open={open ? '' : undefined}
	data-value={keyed ? spot : undefined}
	data-cursor={cursor ? '' : undefined}
	data-ticked={isTicked ? '' : undefined}
	data-tickable={ticks ? '' : undefined}
	data-unread={unread ? '' : undefined}
	class={cn('row', placed && 'row-places', itemClass)}
	{...item}
	onfocusin={(event) => { place(event); item?.onfocusin?.(event); }}
	onclick={(event) => { place(event); item?.onclick?.(event); }}
>
	{@render lead?.()}
	{#if placed && (start || list?.ticking)}
		<span class="row-start" onclickcapture={(event) => { shift = event.shiftKey; }}>
			{#if ticks && value !== undefined}
				<!-- Out of the Tab order: the list is one Tab stop, and x ticks the row the keyboard is on. -->
				<Checkbox
					tabindex={-1}
					aria-labelledby="{id}-title"
					bind:checked={() => isTicked, () => {
						list?.tick(value, shift);
						shift = false;
						ref?.focus({ preventScroll: true });
					}}
				/>
			{:else if list?.ticking}
				<span class="row-tick-gap"></span>
			{/if}
			{@render start?.()}
		</span>
	{/if}
	<RowButton
		bind:ref
		variant="plain"
		class={cn(
			'row-button',
			placed && 'row-press grid gap-x-2.5 gap-y-0 py-2',
			(compact || list?.detail === 'beside') && 'min-h-9 text-sm',
			placed && list?.detail === 'beside' && 'py-1.5',
			unread && 'font-semibold',
			className,
		)}
		aria-current={open ? (rest.href ? 'page' : 'true') : undefined}
		tabindex={keyed && !rest.disabled ? (stop ? 0 : -1) : undefined}
		{...rest}
	>
		{#if placed}
			<span class="row-title" id="{id}-title">{@render children?.()}</span>
			{#if corner !== undefined}
				<span class="row-corner">{#if typeof corner === 'string'}{corner}{:else}{@render corner()}{/if}</span>
			{/if}
			{#if detail !== undefined}
				<span class="row-detail">{#if typeof detail === 'string'}{detail}{:else}{@render detail()}{/if}</span>
			{/if}
		{:else}
			{@render children?.()}
		{/if}
	</RowButton>
	{@render trail?.()}
</li>
