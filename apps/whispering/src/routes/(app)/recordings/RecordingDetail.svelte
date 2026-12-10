<!--
	One recording opened from the Recordings list: when and how long, the
	whole transcript to read and select, its audio, the original before
	cleanup, and what can be done with it. The list already shows the
	words, so this is where the audio, the original and the actions live.

	With no text, a bordered notice stands where the transcript would be,
	so it cannot be read as one: what became of the recording, why, and the
	fix.

	The page places it: a panel beside the list in a wide window, or the
	whole page in a narrow one (`full`), with Back at the top and the
	actions at the bottom. The page owns the one audio player; this only
	shows where it is.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { CopyButton } from '#lib/components/ui/copy-button/index.ts';
	import { IconButton } from '#lib/components/ui/icon-button/index.ts';
	import { cn } from '#lib/components/ui/utils.ts';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PlayIcon from '@lucide/svelte/icons/play';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import XIcon from '@lucide/svelte/icons/x';
	import { dayLabel, formatDuration } from '#lib/feed.ts';
	import { type Listed, showResult, showUntranscribed } from '#lib/result.ts';
	import ToneIcon from '../../ToneIcon.svelte';

	let {
		recording,
		full,
		playing,
		progress,
		onplay,
		ontranscribe,
		ondelete,
		onclose,
		class: className,
	}: {
		recording: Listed;
		/** Fill the page, for a narrow window: Back at the top, the actions at the bottom. */
		full: boolean;
		/** Whether the player is playing this recording now. */
		playing: boolean;
		/** How far the player is through this recording, 0 to 1; 0 when it is on another. */
		progress: number;
		onplay: () => void;
		ontranscribe: () => void;
		ondelete: () => void;
		onclose: () => void;
		class?: string;
	} = $props();

	const busy = $derived(recording.note ? showResult(recording.note).tone === 'busy' : false);
	const instead = $derived(recording.text ? undefined : showUntranscribed(recording));
	const durationMs = $derived(recording.note?.durationMs ?? 0);
	const when = $derived.by(() => {
		const parts = [];
		if (recording.at !== null) {
			const at = new Date(recording.at);
			parts.push(dayLabel(at), at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
		}
		if (durationMs) parts.push(formatDuration(durationMs));
		return parts.join(' · ');
	});
</script>

<aside aria-label="Recording" class={cn('flex min-h-0 flex-col bg-background', className)}>
	{#if full}
		<div class="shrink-0 border-b px-3 py-2">
			<Button variant="ghost" size="sm" onclick={onclose} {@attach (node: HTMLElement) => node.focus()}><ChevronLeftIcon /> Back</Button>
		</div>
	{/if}
	<div class={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4', !full && 'pt-1 pe-6')}>
		<div class="flex min-h-8 items-center gap-2">
			<p class="text-sm text-muted-foreground tabular-nums">{when}</p>
			{#if !full}
				<IconButton label="Close" variant="ghost" size="sm" class="ms-auto -me-2" onclick={onclose}><XIcon /></IconButton>
			{/if}
		</div>

		{#if instead}
			<div class="flex items-start gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-sm" role="status">
				<ToneIcon tone={instead.tone} outline class="mt-0.5 size-4" />
				<div class="flex min-w-0 flex-col gap-0.5">
					<p class="font-medium">{instead.label}</p>
					<!-- A result with no reason of its own (no speech, no note) still says what to do. -->
					{#if instead.detail}
						<p class="text-muted-foreground">{instead.detail}</p>
					{:else if recording.audio && instead.tone !== 'busy'}
						<p class="text-muted-foreground">Nothing was transcribed. Play it to check.</p>
					{/if}
					{#if instead.fix}
						<Button variant="link" size="sm" class="h-auto w-fit p-0" href={instead.fix.href}>{instead.fix.label}</Button>
					{/if}
				</div>
			</div>
		{:else}
			<p class="text-base whitespace-pre-wrap select-text">{recording.text}</p>
		{/if}

		{#if recording.audio}
			<div class="flex items-center gap-3 rounded-lg border py-1 ps-1 pe-3">
				<IconButton label={playing ? 'Pause' : 'Play'} variant="ghost" size="sm" class="rounded-full" onclick={onplay}>
					{#if playing}<PauseIcon />{:else}<PlayIcon />{/if}
				</IconButton>
				<div class="h-1 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Played" aria-valuenow={Math.round(progress * 100)}>
					<div class="h-full bg-primary transition-[width] duration-200" style:width="{progress * 100}%"></div>
				</div>
				{#if durationMs}
					<span class="text-xs text-muted-foreground tabular-nums">{formatDuration(progress * durationMs)} / {formatDuration(durationMs)}</span>
				{/if}
			</div>
		{/if}

		{#if recording.note?.original && !busy}
			<div class="flex flex-col gap-1 border-s-2 ps-3 text-sm text-muted-foreground">
				<p class="text-xs font-medium tracking-wide uppercase">Before cleanup</p>
				<p class="whitespace-pre-wrap select-text">{recording.note.original}</p>
				<CopyButton text={recording.note.original} size="sm" variant="ghost" tabindex={0} class="-ms-2.5 w-fit">Copy original</CopyButton>
			</div>
		{/if}

		{#if !full}{@render actions('flex-wrap')}{/if}
	</div>
	{#if full}{@render actions('shrink-0 border-t p-3 [&>*]:flex-1')}{/if}
</aside>

{#snippet actions(className: string)}
	<div class={cn('flex gap-2', className)}>
		{#if recording.text && !busy}
			<CopyButton text={recording.text} size="sm" variant="outline" tabindex={0}>Copy</CopyButton>
		{/if}
		{#if recording.audio}
			<Button variant="outline" size="sm" disabled={busy} onclick={ontranscribe}>
				<RotateCwIcon /> {recording.text ? 'Transcribe again' : 'Transcribe'}
			</Button>
		{/if}
		<Button variant="outline" size="sm" onclick={ondelete}><Trash2Icon /> Delete</Button>
	</div>
{/snippet}
