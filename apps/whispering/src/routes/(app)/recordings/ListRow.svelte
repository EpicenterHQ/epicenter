<!--
	One recording in the Recordings list: its time, its words, and one
	action at the right end, in a column every row and day heading shares.
	The action is Copy when there are words, the fix when its result has one,
	Transcribe when there is only audio, and nothing while it is transcribed
	or when there is nothing to act on. A resting pointer meets only Copy or
	a harmless fix.

	A recording with words shows no result: how it was delivered (pasted or
	not, cleaned up or not) is the pill's to say at the moment it happens,
	and the note keeps it. With no words, what became of it sits where the
	words would be.

	The same markup at every width. In a narrow list (the list is the
	container) the time moves to a line above two lines of words, and the
	action's tap area grows to 44px.
-->
<script lang="ts">
	import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
	import { CopyButton } from '#lib/components/ui/copy-button/index.ts';
	import { IconButton } from '#lib/components/ui/icon-button/index.ts';
	import { Spinner } from '#lib/components/ui/spinner/index.ts';
	import { cn } from '#lib/components/ui/utils.ts';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import { excerpt } from '#lib/feed.ts';
	import { type Listed, showResult, showUntranscribed } from '#lib/result.ts';
	import ToneIcon from '../../ToneIcon.svelte';
	import { travelName } from '../RecordingRow.svelte';

	let {
		recording,
		search,
		active,
		opened,
		selecting,
		selected,
		travel,
		onopen,
		ontoggle,
		ontranscribe,
	}: {
		recording: Listed;
		/** The search, whose words are marked in the line. */
		search: string;
		/** Whether the keys act on this row; it alone is in the tab order. */
		active: boolean;
		/** Whether this recording is open beside the list. */
		opened: boolean;
		/** Whether the list is picking recordings: a click ticks instead of opening. */
		selecting: boolean;
		selected: boolean;
		/** Carry the view-transition name: only for the three Home also shows. */
		travel: boolean;
		onopen: () => void;
		ontoggle: () => void;
		ontranscribe: () => void;
	} = $props();

	const busy = $derived(recording.note ? showResult(recording.note).tone === 'busy' : false);
	/** What stands in for the words: while it is transcribed, or when it has none. */
	const instead = $derived(busy || !recording.text ? showUntranscribed(recording) : undefined);
	const time = $derived(
		recording.at === null ? '' : new Date(recording.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
	);
	/** The column's icon: a 44px tap in a narrow list, a small button in a wide one. */
	const action = 'size-11 @md:size-8';
</script>

<div
	class={cn(
		'flex scroll-mt-10 items-center gap-2 border-b ps-2',
		opened ? 'bg-muted' : selected ? 'bg-muted/60' : 'hover:bg-muted/50',
		active && 'shadow-[inset_2px_0_0_var(--color-primary)]',
	)}
	style:view-transition-name={travel ? travelName(recording.id) : undefined}
>
	{#if selecting}
		<Checkbox checked={selected} onCheckedChange={ontoggle} aria-label="Select this recording" />
	{/if}
	<button
		type="button"
		data-row={recording.id}
		tabindex={active ? 0 : -1}
		aria-pressed={selecting ? selected : undefined}
		class="flex min-h-10 min-w-0 flex-1 flex-col items-start gap-0.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 @md:flex-row @md:items-center @md:gap-3"
		onclick={selecting ? ontoggle : onopen}
	>
		<span class="shrink-0 text-xs text-muted-foreground tabular-nums @md:w-16 @md:text-sm">{time}</span>
		{#if instead}
			<span class="flex min-w-0 items-center gap-2 text-muted-foreground">
				{#if instead.tone === 'busy'}<Spinner />{:else}<ToneIcon tone={instead.tone} class="size-4" />{/if}
				<span class="truncate">{instead.label}</span>
			</span>
		{:else}
			<span class="line-clamp-2 min-w-0 @md:line-clamp-1">
				{#each excerpt(recording.text, search, 160) as part}
					{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit">{part.text}</mark>{:else}{part.text}{/if}
				{/each}
			</span>
		{/if}
	</button>
	<!-- The one action, in the column the day heading's Delete shares; outside the row's button, so it is its own press. -->
	<div class="flex w-11 shrink-0 justify-center @md:w-8">
		{#if selecting || busy}
			<!-- Nothing to act on one at a time. -->
		{:else if recording.text}
			<CopyButton text={recording.text} size="icon-sm" class={action} />
		{:else if instead?.fix}
			<IconButton label={instead.fix.label} href={instead.fix.href} variant="ghost" size="sm" class={action} tabindex={-1}>
				<SettingsIcon />
			</IconButton>
		{:else if recording.audio}
			<IconButton label="Transcribe" variant="ghost" size="sm" class={action} tabindex={-1} onclick={ontranscribe}>
				<RotateCwIcon />
			</IconButton>
		{/if}
	</div>
</div>
