<!-- History shares one reader. Only recordings have audio and transcription actions.
	The page owns the player and opens the reader full-screen in narrow windows. -->
<script lang="ts">
	import { Button, IconButton, cn } from '@epicenter/ui';
	import SendToEpicenter from './SendToEpicenter.svelte';
	import MoreActions from './MoreActions.svelte';
	import type { Draft } from '../DictationEditor.svelte';
	import { selectedPassage } from '#lib/selection.ts';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { copies } from '#lib/feedback.ts';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PlayIcon from '@lucide/svelte/icons/play';
	import XIcon from '@lucide/svelte/icons/x';
	import { dayLabel, formatDuration, isRecording, type HistoryItem } from '#lib/feed.ts';
	import { type Listed, showResult, showUntranscribed } from '#lib/result.ts';
	import ToneIcon from '../../ToneIcon.svelte';

	let {
		item,
		full,
		playing,
		progress,
		onplay,
		onedit,
		ontranscribe,
		ondelete,
		onclose,
		class: className,
	}: {
		item: HistoryItem;
		/** Fill the page, for a narrow window: Back at the top, the actions at the bottom. */
		full: boolean;
		/** Whether the player is playing this recording now. */
		playing: boolean;
		/** How far the player is through this recording, 0 to 1; 0 when it is on another. */
		progress: number;
		onplay: () => void;
		onedit: (draft: Draft, deleting?: boolean) => void;
		ontranscribe: (recording: Listed) => void;
		ondelete: (recording: Listed) => void;
		onclose: () => void;
		class?: string;
	} = $props();

	const recording = $derived(isRecording(item) ? item : undefined);
	const saved = $derived('kept' in item ? item.kept : undefined);
	const busy = $derived(recording?.note ? showResult(recording.note).tone === 'busy' : false);
	const instead = $derived(recording && (busy || !recording.text) ? showUntranscribed(recording) : undefined);
	const durationMs = $derived(recording?.note?.durationMs ?? 0);

	function when(time: number) {
		const date = new Date(time);
		return `${dayLabel(date)} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
	}

	let transcript = $state<HTMLParagraphElement>();
	let originalText = $state<HTMLParagraphElement>();
	let selection = $state('');

	export function readSelection() {
		selection = selectedPassage(window.getSelection(), [transcript, originalText]);
		return selection;
	}

	function saveText() {
		const words = readSelection();
		if (saved && !words) return;
		onedit({ body: words || item.text, at: saved ? saved.recordedAt ?? null : item.at });
	}

	const more = $derived.by(() => {
		const source = recording;
		const copy = saved;
		if (copy) return [{ label: 'Delete saved text…', run: () => onedit(copy, true), danger: true }];
		if (!source) return [];
		const remove = { label: 'Delete recording…', run: () => ondelete(source), danger: true };
		if (!source.audio || !source.text) return [remove];
		return [{ label: 'Transcribe again…', run: () => ontranscribe(source), disabled: busy }, remove];
	});
</script>

<svelte:document onselectionchange={readSelection} />

<aside aria-label={saved ? 'Saved text' : 'Recording'} class={cn('flex min-h-0 flex-col bg-background', className)}>
	{#if full}
		<div class="shrink-0 border-b px-3 py-2">
			<Button variant="plain" onclick={onclose} {@attach (node: HTMLElement) => node.focus()}><ChevronLeftIcon /> Back</Button>
		</div>
	{/if}
	<div class={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4', !full && 'pt-1 pe-6')}>
		<div class="flex min-h-8 items-center gap-2">
			<div class="text-sm text-muted-foreground tabular-nums">
				{#if saved}
					<p>Saved {item.at === null ? 'on an unknown date' : when(item.at)}</p>
					{#if saved.recordedAt != null}<p>Recorded {when(saved.recordedAt)}</p>{/if}
				{:else}
					{item.at === null ? 'Unknown date' : when(item.at)}{durationMs ? ` · ${formatDuration(durationMs)}` : ''}
				{/if}
			</div>
			{#if !full}
				<IconButton label="Close" class="ms-auto -me-2" onclick={onclose}><XIcon /></IconButton>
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
					{:else if recording?.audio && instead.tone !== 'busy'}
						<p class="text-muted-foreground">Nothing was transcribed. Play it to check.</p>
					{/if}
					{#if instead.fix}
						<Button variant="plain" class="h-auto w-fit p-0 underline underline-offset-4" href={instead.fix.href}>{instead.fix.label}</Button>
					{/if}
				</div>
			</div>
		{:else}
			<p bind:this={transcript} class="text-base whitespace-pre-wrap select-text">{item.text}</p>
		{/if}

		{#if recording?.audio}
			<div class="flex items-center gap-3 rounded-lg border py-1 ps-1 pe-3">
				<IconButton label={playing ? 'Pause' : 'Play'} class="rounded-full" onclick={onplay}>
					{#if playing}<PauseIcon class="size-3.5 fill-current" />{:else}<PlayIcon class="size-3.5 translate-x-px fill-current" />{/if}
				</IconButton>
				<div class="h-1 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Played" aria-valuenow={Math.round(progress * 100)}>
					<div class="h-full bg-primary" style:width="{progress * 100}%"></div>
				</div>
				{#if durationMs}
					<span class="text-xs text-muted-foreground tabular-nums">{formatDuration(progress * durationMs)} / {formatDuration(durationMs)}</span>
				{/if}
			</div>
		{/if}

		{#if recording?.note?.original && !busy}
			{@const original = recording.note.original}
			<div class="flex flex-col gap-1 border-s-2 ps-3 text-sm text-muted-foreground">
				<p class="text-xs font-medium tracking-wide uppercase">Before cleanup</p>
				<p bind:this={originalText} class="whitespace-pre-wrap select-text">{original}</p>
				<Button variant="plain" class="-ms-2.5 w-fit" command={copies.original(recording)}><CopyIcon /> Copy original</Button>
			</div>
		{/if}

		{#if !full}{@render actions('')}{/if}
		{#if saved}
			{#key saved.version}
				<SendToEpicenter item={saved} {onedit} />
			{/key}
		{/if}
	</div>
	{#if full}{@render actions('shrink-0 border-t p-3 [&>*]:flex-1')}{/if}
</aside>

{#snippet actions(className: string)}
	<div class={cn('flex flex-wrap gap-2', className)}>
		{#if item.text && !busy}
			<Button onmousedown={(event) => event.preventDefault()} command={copies.text(item, selection)}>
				<CopyIcon /> {selection ? 'Copy selection' : 'Copy'}
			</Button>
			{#if !saved || selection}
				<Button onmousedown={(event) => event.preventDefault()} onclick={saveText}>
					{selection ? 'Save selection…' : 'Save text…'}
				</Button>
			{/if}
		{/if}
		{#if saved}
			{@const copy = saved}
			<Button onclick={() => onedit(copy)}>Edit</Button>
		{:else if recording?.audio && !recording.text}
			{@const source = recording}
			<Button disabled={busy} onclick={() => ontranscribe(source)}>Transcribe</Button>
		{/if}
		<MoreActions label={saved ? 'Saved text actions' : 'Recording actions'} actions={more} />
	</div>
{/snippet}
