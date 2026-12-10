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
	words would be, in a quiet outline mark: the words say what is wrong.

	The same markup at every width: the time is a column at the left,
	level with the first line of words. In a narrow list (the list is the
	container) the time is smaller and the words take two lines, so a row
	is as tall as what it holds. The action stays a small icon on the first
	line; its tap area reaches 44px past its edges without making the row
	taller.

	One kind of highlight: the open recording is filled, and the row the
	keys act on, or under the pointer, is filled more lightly.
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
		tabbable,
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
		/** Whether this row is the list's one stop in the tab order. */
		tabbable: boolean;
		/** Whether the keys act on this row, shown while nothing is open. */
		active: boolean;
		/** Whether this recording is open. */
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
	/** The column's icon: small, with a tap area 44px across that adds nothing to the row's height. */
	const action = "relative size-7 after:absolute after:-inset-2 after:content-['']";
</script>

<div
	class={cn(
		'flex scroll-mt-10 items-start gap-2 border-b ps-2',
		opened ? 'bg-muted' : selected ? 'bg-muted/60' : active ? 'bg-muted/50' : 'hover:bg-muted/50',
	)}
	style:view-transition-name={travel ? travelName(recording.id) : undefined}
>
	{#if selecting}
		<Checkbox class="mt-2.5 @md:mt-3" checked={selected} onCheckedChange={ontoggle} aria-label="Select this recording" />
	{/if}
	<button
		type="button"
		data-row={recording.id}
		tabindex={tabbable ? 0 : -1}
		aria-pressed={selecting ? selected : undefined}
		class="flex min-w-0 flex-1 items-start gap-2 py-2 text-left text-sm leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 @md:gap-3 @md:py-2.5"
		onclick={selecting ? ontoggle : onopen}
	>
		<span class="w-16 shrink-0 text-xs/5 whitespace-nowrap text-muted-foreground tabular-nums @md:text-sm/5">{time}</span>
		{#if instead}
			<span class="flex min-w-0 items-center gap-2 text-muted-foreground">
				{#if instead.tone === 'busy'}<Spinner class="size-3.5" />{:else}<ToneIcon tone={instead.tone} outline class="size-3.5 text-muted-foreground" />{/if}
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
	<!--
		The one action, in the column the day heading's Delete shares: one
		line high and level with the first line of words, outside the row's
		button so it is its own press.
	-->
	<div class="mt-2 flex h-5 w-8 shrink-0 items-center justify-center @md:mt-2.5">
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
