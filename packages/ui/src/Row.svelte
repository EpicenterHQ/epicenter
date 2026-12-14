<!--
	One row of a List: one shape and one thing to press, a link with `href`, else a button. `current`, ticked and
	the keyboard's place paint the whole row, never only its button; unread makes its words bold and `done`
	strikes its title through. A `value` names the row to its List's cursor and ticks (see List.svelte);
	without one the row makes one up, so every list keeps the keyboard's place.

	A row has five places, and the app fills them without laying them out: `start` (an avatar, or a box such
	as a Done box), the title (its children), `corner` (a count, a pill, and `when` it was), `detail` (one
	more line) and `end` (the one action a row may hold, such as Copy). The List's `variant` says whether the
	detail sits under the title or beside it (`table`). The whole row is the press target; a box in `start` and the
	action in `end` sit above it, beside the row's button rather than inside it, because a button cannot live
	inside another or inside a link. `end` is a column the list's headings share, so every action lines up.
	In a List that ticks, the row draws its tick box in `start` unless `tickable` is false. A row takes no
	`class`: what it needs that the places lack is added to the block.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Button, { type ButtonProps } from './Button.svelte';
	import Checkbox from './Checkbox.svelte';
	import { getContext } from 'svelte';
	import { cn } from './utils.js';
	import { listContextKey, type ListContext } from './list-context.js';
	import { brief, moment, type When } from './when.js';

	let {
		current = false,
		value,
		unread = false,
		done = false,
		start,
		corner,
		when,
		detail,
		end,
		tickable = true,
		children,
		ref = $bindable(null),
		...rest
	}: Omit<ButtonProps, 'variant' | 'class'> & {
		/** The active or open item: the current view, tab, or opened record. */
		current?: boolean;
		/** Names this row to its List's cursor and its ticks. Without one the row makes one up. */
		value?: string;
		unread?: boolean;
		/** Finished: the title is struck through and quiet, as a completed task's is. */
		done?: boolean;
		/** Before the title: an avatar, or a box such as a Done box. */
		start?: Snippet;
		/** The top-right corner: a time, a count, a pill. */
		corner?: string | Snippet;
		/**
		 * When it was, last in the corner: a timestamp (an ISO string, milliseconds or a Date), worded as the time
		 * today, the weekday within a week and the date before that, or words shown as they are.
		 */
		when?: When | null;
		/** One more line, under the title or beside it as the List says. A `<small>` in it is a quieter second part. */
		detail?: string | Snippet;
		/**
		 * The one action a row may hold, at its end, beside the row's button: usually an `IconButton`, such as
		 * Copy. Spread `props` onto it: its `tabindex` keeps the list one Tab stop, so only the action of the row
		 * the keyboard is on is reached by Tab, straight after the row.
		 */
		end?: Snippet<[props: { tabindex: number | undefined }]>;
		/** In a List that ticks, whether this row has a tick box. */
		tickable?: boolean;
		children?: Snippet;
	} = $props();

	const list = getContext<ListContext | undefined>(listContextKey);
	const id = $props.id();
	// Every row in a List has a place the keyboard can be on: its value, or one of its own.
	const spot = $derived(value ?? id);
	const keyed = list !== undefined;
	const cursor = $derived(keyed && list?.cursor === spot);
	const ticks = $derived(keyed && value !== undefined && tickable && (list?.ticking ?? false));
	const isTicked = $derived(ticks && value !== undefined && (list?.isTicked(value) ?? false));
	const at = $derived(when == null ? undefined : moment(when));
	// A timestamp is worded for a corner; words are shown as they are; no time, or an empty one, shows nothing.
	const whenWords = $derived(at ? brief(at) : when == null ? '' : String(when));
	// A click on the tick box with Shift held reaches from the row last ticked. The box reports only its new state.
	let shift = false;

	$effect(() => {
		if (cursor) return list?.claim();
	});
	$effect(() => {
		if (current) return list?.claimCurrent();
	});
	// The list's one Tab stop: the cursor's row; before there is one, the current row; with neither, every row.
	const stop = $derived(cursor || (!list?.cursorShown && (current || !list?.currentShown)));

	// Focusing or clicking the row's button names it the cursor; its tick box and menu do not. Safari focuses no
	// link or button on a click, so a click counts as well as focus.
	function place(event: Event) {
		if (list && ref?.contains(event.target as Node)) list.cursor = spot;
	}
</script>

<!-- The click and focus are the row's own button's, heard here as they bubble; the item takes neither itself. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<li
	data-slot="row"
	data-current={current ? '' : undefined}
	data-value={keyed ? spot : undefined}
	data-cursor={cursor ? '' : undefined}
	data-ticked={isTicked ? '' : undefined}
	data-tickable={ticks ? '' : undefined}
	data-unread={unread ? '' : undefined}
	data-done={done ? '' : undefined}
	class="row"
	onfocusin={place}
	onclick={place}
>
	{#if start || list?.ticking}
		<span class="row-start" onclickcapture={(event) => { shift = event.shiftKey; }}>
			{#if ticks && value !== undefined}
				<!-- Out of the Tab order: the list is one Tab stop, and x ticks the row the keyboard is on. -->
				<Checkbox
					tabindex={-1}
					aria-labelledby={detail === undefined ? `${id}-title` : `${id}-title ${id}-detail`}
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
	<Button
		showShortcut={false}
		bind:ref
		variant="plain"
		class={cn(
			'row-button row-press grid h-auto min-h-(--control-height) justify-start gap-x-(--control-gap) gap-y-0 px-(--row-padding) py-(--control-inset) text-left text-base font-normal whitespace-normal',
			list?.variant === 'nav' && 'min-h-(--nav-height) text-sm py-(--nav-padding-y)',
			list?.variant === 'table' && 'min-h-(--nav-height) text-sm py-[min(var(--control-inset),var(--nav-padding-y),0.375rem)]',
			unread && 'font-semibold',
		)}
		aria-current={current ? (rest.href ? 'page' : 'true') : undefined}
		tabindex={keyed && !rest.disabled ? (stop ? 0 : -1) : undefined}
		{...rest}
	>
		<span class="row-title" id="{id}-title">{@render children?.()}</span>
		{#if corner !== undefined || whenWords}
			<span class="row-corner">
				{#if typeof corner === 'string'}{corner}{:else}{@render corner?.()}{/if}
				{#if at}<time class="row-when" datetime={at.toISOString()}>{whenWords}</time>{:else if whenWords}<span class="row-when">{whenWords}</span>{/if}
			</span>
		{/if}
		{#if detail !== undefined}
			<span class="row-detail" id="{id}-detail">{#if typeof detail === 'string'}{detail}{:else}{@render detail()}{/if}</span>
		{/if}
	</Button>
	{#if end}
		<span class="list-end row-end">{@render end({ tabindex: keyed && !rest.disabled ? (stop ? 0 : -1) : undefined })}</span>
	{/if}
</li>
