<script lang="ts">
	import { Button, cn, IconButton } from '@epicenter/ui';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PlayIcon from '@lucide/svelte/icons/play';
	import XIcon from '@lucide/svelte/icons/x';

	import { dayLabel, formatDuration } from '#lib/feed.ts';
	import { copies, revealRecording } from '#lib/feedback.ts';
	import {
		hasTranscript,
		isBusy,
		type Listed,
		showUntranscribed,
	} from '#lib/result.ts';
	import { selectedPassage } from '#lib/selection.ts';

	import ToneIcon from '../../ToneIcon.svelte';
	import MoreActions from './MoreActions.svelte';

	let {
		item,
		full,
		playing,
		progress,
		onplay,
		ontranscribe,
		ondelete,
		onclose,
		class: className,
	}: {
		item: Listed;
		/** Fill the page, for a narrow window: Back at the top, the actions at the bottom. */
		full: boolean;
		/** Whether the player is playing this recording now. */
		playing: boolean;
		/** How far the player is through this recording, 0 to 1; 0 when it is on another. */
		progress: number;
		onplay: () => void;
		ontranscribe: (recording: Listed) => void;
		ondelete: (recording: Listed) => void;
		onclose: () => void;
		class?: string;
	} = $props();

	const busy = $derived(item.note ? isBusy(item.note) : false);
	const instead = $derived(
		busy || !item.text ? showUntranscribed(item) : undefined,
	);
	const durationMs = $derived(item.note?.durationMs ?? 0);

	function when(time: number) {
		const date = new Date(time);
		return `${dayLabel(date)} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
	}

	let transcript = $state<HTMLParagraphElement>();
	let originalText = $state<HTMLParagraphElement>();
	let selection = $state('');

	export function readSelection() {
		selection = selectedPassage(window.getSelection(), [
			transcript,
			originalText,
		]);
		return selection;
	}

	// Native Copy (including the Edit menu) otherwise includes player times
	// and the Before cleanup heading when a selection spans both paragraphs.
	function copyPassage(event: ClipboardEvent) {
		if (event.defaultPrevented || !event.clipboardData) return;
		if (
			event.target instanceof Element &&
			event.target.closest('input, textarea, [contenteditable]')
		)
			return;
		const words = readSelection();
		if (!words) return;
		event.clipboardData.setData('text/plain', words);
		event.preventDefault();
	}

	const more = $derived.by(() => {
		const source = item;
		const remove = {
			label: 'Delete recording…',
			run: () => ondelete(source),
			danger: true,
		};
		const reveal = { ...revealRecording(source), disabled: busy };
		if (!source.audio || !hasTranscript(source)) return [reveal, remove];
		return [
			{
				label: 'Transcribe again…',
				run: () => ontranscribe(source),
				disabled: busy,
			},
			reveal,
			remove,
		];
	});
</script>

<svelte:document onselectionchange={readSelection} oncopy={copyPassage} />

<aside
	aria-label="Recording"
	class={cn('bg-background flex min-h-0 flex-col', className)}
>
	{#if full}
		<div class="shrink-0 border-b px-3 py-2">
			<Button
				variant="ghost"
				onclick={onclose}
				{@attach (node: HTMLElement) => node.focus()}
				><ChevronLeftIcon /> Back</Button
			>
		</div>
	{/if}
	<div
		class={cn(
			'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4',
			!full && 'pe-6 pt-1',
		)}
	>
		<div class="flex min-h-8 items-center gap-2">
			<div class="text-muted-foreground text-sm tabular-nums">
				{item.at === null ? 'Unknown date' : when(item.at)}{durationMs
					? ` · ${formatDuration(durationMs)}`
					: ''}
			</div>
			{#if !full}
				<IconButton label="Close" class="ms-auto -me-2" onclick={onclose}
					><XIcon /></IconButton
				>
			{/if}
		</div>

		{#if instead}
			<div
				class="bg-card flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm"
				role="status"
			>
				<ToneIcon tone={instead.tone} outline class="mt-0.5 size-4" />
				<div class="flex min-w-0 flex-col gap-0.5">
					<p class="font-medium">{instead.label}</p>
					<!-- A result with no reason of its own (no speech, no note) still says what to do. -->
					{#if instead.detail}
						<p class="text-muted-foreground">{instead.detail}</p>
					{:else if item.audio && !item.note?.original && instead.tone !== 'busy'}
						<p class="text-muted-foreground">
							Nothing was transcribed. Play it to check.
						</p>
					{/if}
					{#if instead.fix}
						<Button variant="link" class="w-fit" href={instead.fix.href}
							>{instead.fix.label}</Button
						>
					{/if}
				</div>
			</div>
		{:else}
			<p
				bind:this={transcript}
				class="text-base whitespace-pre-wrap select-text"
			>
				{item.text}
			</p>
		{/if}

		{#if item.audio}
			<div class="flex items-center gap-3 rounded-lg border py-1 ps-1 pe-3">
				<IconButton label={playing ? 'Pause' : 'Play'} onclick={onplay}>
					{#if playing}<PauseIcon
							class="size-3.5 fill-current"
						/>{:else}<PlayIcon
							class="size-3.5 translate-x-px fill-current"
						/>{/if}
				</IconButton>
				<div
					class="bg-muted h-1 flex-1 overflow-hidden rounded-full"
					role="progressbar"
					aria-label="Played"
					aria-valuenow={Math.round(progress * 100)}
				>
					<div class="bg-primary h-full" style:width="{progress * 100}%"></div>
				</div>
				{#if durationMs}
					<span class="text-muted-foreground text-xs tabular-nums"
						>{formatDuration(progress * durationMs)} / {formatDuration(
							durationMs,
						)}</span
					>
				{/if}
			</div>
		{/if}

		{#if item.note?.original && !busy}
			{@const original = item.note.original}
			<div
				class="text-muted-foreground flex flex-col gap-1 border-s-2 ps-3 text-sm"
			>
				<p class="text-xs font-medium tracking-wide uppercase">
					Before cleanup
				</p>
				<p bind:this={originalText} class="whitespace-pre-wrap select-text">
					{original}
				</p>
				<Button
					variant="ghost"
					class="-ms-2.5 w-fit"
					command={copies.original(item)}><CopyIcon /> Copy original</Button
				>
			</div>
		{/if}

		{#if !full}{@render actions('')}{/if}
	</div>
	{#if full}{@render actions('shrink-0 border-t p-3 [&>*]:flex-1')}{/if}
</aside>

{#snippet actions(className: string)}
	<div class={cn('flex flex-wrap gap-2', className)}>
		{#if (selection || item.text) && !busy}
			<Button
				variant="outline"
				onmousedown={(event) => event.preventDefault()}
				command={copies.text(item, selection)}
			>
				<CopyIcon />
				{selection ? 'Copy selection' : 'Copy'}
			</Button>
		{/if}
		{#if item.audio && !hasTranscript(item)}
			<Button
				variant="outline"
				disabled={busy}
				onclick={() => ontranscribe(item)}>Transcribe</Button
			>
		{/if}
		<MoreActions label="Recording actions" actions={more} />
	</div>
{/snippet}
