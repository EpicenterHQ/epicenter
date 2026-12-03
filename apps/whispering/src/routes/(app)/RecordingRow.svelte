<!--
	One recording as a line: its time, length, and the words around a search
	match (or its first words). A recording with no text says so. The line
	links to the recording in Recordings, so the address names the open one.

	What became of its take since the app opened (`result(id)`, in the words
	`showResult` gives the pill too) shows with it: transcribing or cleaning
	up in place of the text, and under the text why it has none or went out
	another way than asked, with the fix. Where cleanup changed the text,
	Home's lines say so and offer the original; in Recordings the reading
	pane does.
-->
<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import { CopyButton } from '@epicenter/ui/copy-button';
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import type { Recording } from '#lib/data/recordings.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { excerpt, formatDuration } from '#lib/feed.ts';
	import { showResult } from '#lib/take-result.ts';

	let {
		recording,
		query = '',
		selected = false,
		copy = false,
	}: {
		recording: Recording;
		/** The search, whose words the line shows and marks. */
		query?: string;
		selected?: boolean;
		/** Offer Copy at the end of the line, and the original under it where cleanup changed the text. */
		copy?: boolean;
	} = $props();

	const dictation = getDictation();
	const shown = $derived.by(() => {
		const result = dictation.result(recording.id);
		return result && showResult(result);
	});
	/**
	 * Why the take has no text, or went out another way than asked. With no
	 * text the label is already where the text would be, so only the reason
	 * follows.
	 */
	const why = $derived.by(() => {
		if (!shown || shown.tone === 'busy' || shown.tone === 'good') return undefined;
		if (!recording.transcript) return shown.detail;
		return shown.detail ? `${shown.label}: ${shown.detail}` : shown.label;
	});
	/** The server's own words, where cleanup changed them and this line offers them. */
	const cleaned = $derived(copy && shown?.tone !== 'busy' ? recording.original : undefined);
	const time = $derived(
		recording.at?.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) ?? recording.id,
	);
	const length = $derived(recording.durationMs === undefined ? '' : formatDuration(recording.durationMs));
</script>

<div class={cn('flex flex-col gap-1 rounded-md px-3 py-2 text-sm hover:bg-muted', selected && 'bg-muted')}>
	<div class="flex items-center gap-3">
		<a
			href="/recordings?id={encodeURIComponent(recording.id)}"
			class="flex min-w-0 flex-1 items-baseline gap-3"
			aria-current={selected ? 'true' : undefined}
			data-sveltekit-replacestate={selected || undefined}
			data-sveltekit-reset="false"
		>
			<span class="w-16 shrink-0 tabular-nums text-muted-foreground">{time}</span>
			{#if shown?.tone === 'busy'}
				<span class="flex items-center gap-2 text-muted-foreground"><Spinner /> {shown.label}</span>
			{:else if !recording.transcript}
				<span class="flex items-center gap-2 text-muted-foreground">
					<CircleAlertIcon class={cn('size-4', shown?.tone !== 'note' && 'text-destructive')} />
					{shown?.label ?? (recording.audio ? 'Not transcribed' : 'No transcript and no audio')}
				</span>
			{:else}
				<span class="min-w-0 flex-1 truncate">
					{#each excerpt(recording.transcript, query) as part}
						{#if part.hit}<mark class="rounded-sm bg-yellow-500/30 text-inherit">{part.text}</mark>{:else}{part.text}{/if}
					{/each}
				</span>
			{/if}
			<span class="ml-auto shrink-0 tabular-nums text-muted-foreground">{length}</span>
		</a>
		{#if copy && recording.transcript}
			<CopyButton text={recording.transcript} size="sm" variant="ghost">Copy</CopyButton>
		{/if}
	</div>
	<!-- Outside the link, so the fix and the original are their own presses; under the text, past the time. -->
	{#if why || shown?.fix || cleaned}
		<p class="flex flex-wrap items-center gap-x-2 pl-19 text-xs text-muted-foreground">
			{#if why}<span>{why}</span>{:else if cleaned}<span>Cleaned up</span>{/if}
			{#if shown?.fix}
				<Button variant="link" size="sm" class="h-auto p-0 text-xs" href={shown.fix.href}>{shown.fix.label}</Button>
			{/if}
			{#if cleaned}
				<CopyButton text={cleaned} size="sm" variant="link" class="h-auto p-0 text-xs">Use original</CopyButton>
			{/if}
		</p>
	{/if}
</div>
