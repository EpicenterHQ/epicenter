<script lang="ts">
	import {
		Button,
		buttonStyles,
		cn,
		Dialog,
		DropdownMenu,
		IconButton,
		Textarea,
	} from '@epicenter/ui';
	import PauseIcon from '@lucide/svelte/icons/pause';
	import PlayIcon from '@lucide/svelte/icons/play';
	import XIcon from '@lucide/svelte/icons/x';
	import { mutation, runMutation } from 'wellcrafted/query';

	import { dayLabel, formatDuration } from '#lib/feed.ts';
	import { copies, revealRecording } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { recordings } from '#lib/recordings.ts';
	import type { Listed_Serialize as Listed } from '#lib/bindings.gen.ts';
	import {
		hasTranscript,
		isBusy,
		showResult,
		showUntranscribed,
	} from '#lib/result.ts';
	import { selectedPassage } from '#lib/selection.ts';

	import ToneIcon from '../../ToneIcon.svelte';
	import ResultAlert from '../ResultAlert.svelte';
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
	const outcome = $derived(item.note && !isBusy(item.note) ? item.note : null);
	const original = $derived(copies.original(item));
	const editLabel = $derived(
		item.text ? 'Edit transcript' : 'Write transcript',
	);

	function when(time: number) {
		const date = new Date(time);
		return `${dayLabel(date)} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
	}

	let transcript = $state<HTMLParagraphElement>();
	let originalText = $state<HTMLParagraphElement>();
	let selection = $state('');
	let editing = $state(false);
	let draft = $state('');
	let target = $state({ id: '', base: '' });
	let saving = $state(false);
	let error = $state('');

	function edit() {
		target = { id: item.id, base: item.text };
		draft = item.text;
		error = '';
		editing = true;
	}

	async function save() {
		saving = true;
		try {
			const { error: failure } = await runMutation(
				queryClient,
				mutation(app.recordings.correct),
				{ ...target, text: draft },
			);
			if (failure) error = failure.message;
			else editing = false;
		} finally {
			saving = false;
		}
	}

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
</script>

<svelte:document onselectionchange={readSelection} oncopy={copyPassage} />

<Dialog.Root bind:open={editing}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{editLabel}</Dialog.Title>
			<Dialog.Description>
				{recordings.desktop
					? 'This changes History only. It won’t copy or paste the text.'
					: 'Your changes are saved only in this browser.'}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Body class="space-y-3">
			{#if item.audio && !recordings.desktop}
				{@render player()}
			{/if}
			<Textarea
				aria-label="Transcript"
				autofocus
				rows={8}
				bind:value={draft}
				disabled={saving}
			/>
			{#if error}<p role="alert" class="text-destructive">{error}</p>{/if}
		</Dialog.Body>
		<Dialog.Footer>
			<Button
				variant="outline"
				command={{
					label: 'Cancel',
					disabled: saving,
					run: () => {
						editing = false;
					},
				}}
			/>
			<Button
				command={{
					label: 'Save transcript',
					disabled: !draft.trim() || draft === target.base,
					pending: saving,
					run: save,
				}}
			/>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<aside
	aria-label="Recording"
	class={cn('bg-background flex min-h-0 flex-col', className)}
>
	{#if full}
		<div class="shrink-0 border-b px-3 py-2">
			<Button
				variant="ghost"
				command={{ label: 'Back', run: onclose }}
				{@attach (node: HTMLElement) => node.focus()}
			/>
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
				<IconButton
					class="ms-auto -me-2"
					command={{ label: 'Close', run: onclose }}
				>
					<XIcon />
				</IconButton>
			{/if}
		</div>

		{#if !recordings.desktop}
			{#if item.audio}{@render player()}{/if}
			{#if !full}{@render actions('')}{/if}
		{/if}

		{#if instead && !recordings.desktop && item.audio && !busy}
			<p class="text-muted-foreground text-sm">
				{#if recordings.canTranscribe}
					Write a transcript yourself, or choose Transcribe to review where your
					audio will be sent.
				{:else}
					Write a transcript yourself or <a
						class="underline"
						href="/settings#dictation">set up transcription</a
					>.
				{/if}
			</p>
		{:else if instead}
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
					{:else if item.audio && !outcome?.original && instead.tone !== 'busy'}
						<p class="text-muted-foreground">
							Nothing was transcribed. Play it to check.
						</p>
					{/if}
					{#if instead.fix}
						<a
							class={cn(buttonStyles({ variant: 'link' }), 'w-fit')}
							href={instead.fix.href}
						>
							{instead.fix.label}
						</a>
					{/if}
				</div>
			</div>
		{:else}
			{#if outcome?.problem === 'NotCopied'}
				<ResultAlert shown={showResult(outcome)} />
			{/if}
			<p
				bind:this={transcript}
				class="text-base wrap-anywhere whitespace-pre-wrap select-text"
			>
				{item.text}
			</p>
		{/if}

		{#if recordings.desktop && item.audio}{@render player()}{/if}

		{#if original && outcome?.original}
			<div
				class="text-muted-foreground flex flex-col gap-1 border-s-2 ps-3 text-sm"
			>
				<p class="text-xs font-medium tracking-wide uppercase">
					Original transcript
				</p>
				<p
					bind:this={originalText}
					class="wrap-anywhere whitespace-pre-wrap select-text"
				>
					{outcome.original}
				</p>
				<Button variant="ghost" class="-ms-2.5 w-fit" command={original} />
			</div>
		{/if}

		{#if !full && recordings.desktop}{@render actions('')}{/if}
	</div>
	{#if full}{@render actions('shrink-0 border-t p-3 [&>*]:flex-1')}{/if}
</aside>

{#snippet player()}
	<div class="flex items-center gap-3 rounded-lg border py-1 ps-1 pe-3">
		<IconButton command={{ label: playing ? 'Pause' : 'Play', run: onplay }}>
			{#if playing}<PauseIcon class="size-3.5 fill-current" />{:else}<PlayIcon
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
{/snippet}

{#snippet actions(className: string)}
	<div class={cn('flex flex-wrap gap-2', className)}>
		{#if (selection || item.text) && !busy}
			<Button
				variant="outline"
				onmousedown={(event) => event.preventDefault()}
				command={selection
					? copies.text(item, selection)
					: { ...copies.text(item), label: 'Copy' }}
			/>
		{/if}
		{#if !busy && (item.text || (!recordings.desktop && item.audio))}
			<Button variant="outline" command={{ label: editLabel, run: edit }} />
		{/if}
		{#if recordings.canTranscribe && item.audio && !hasTranscript(item)}
			<Button
				variant="outline"
				command={{
					label: 'Transcribe',
					disabled: busy,
					run: () => ontranscribe(item),
				}}
			/>
		{/if}
		<MoreActions label="Recording actions">
			{#if recordings.canTranscribe && item.audio && hasTranscript(item)}
				<DropdownMenu.Item
					command={{
						label: 'Transcribe again…',
						run: () => ontranscribe(item),
						disabled: busy,
					}}
				/>
			{/if}
			<DropdownMenu.Item
				command={{ ...revealRecording(item), disabled: busy }}
			/>
			<DropdownMenu.Item
				variant="destructive"
				command={{ label: 'Delete recording…', run: () => ondelete(item) }}
			/>
		</MoreActions>
	</div>
{/snippet}
