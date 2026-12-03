<!--
	The strip at the top of any screen but Home while a take starts, runs or
	saves: a clock, the microphone's live level, and Stop. When the
	microphone has sent no sound for a few seconds, it says so, so a muted
	microphone shows up during the take rather than in an empty transcript.

	A take that went wrong before it made a recording has no row to show it
	on, so it stays here, with its fix, until dismissed or the next take.
	Home's recorder says the same there.
-->
<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import { IconButton } from '@epicenter/ui/icon-button';
	import { Spinner } from '@epicenter/ui/spinner';
	import SquareIcon from '@lucide/svelte/icons/square';
	import XIcon from '@lucide/svelte/icons/x';
	import { getDictation } from '#lib/dictation-view.ts';
	import { showResult } from '#lib/take-result.ts';
	import Elapsed from '../Elapsed.svelte';
	import LevelMeter from '../LevelMeter.svelte';
	import ResultNote from './ResultNote.svelte';

	const dictation = getDictation();
	const { perform } = dictation;
	const take = $derived(dictation.take());
	const outcome = $derived(dictation.outcome());
	const unrecorded = $derived(outcome && outcome.id === undefined ? showResult(outcome) : undefined);
</script>

{#if take.kind !== 'idle'}
<div class="flex items-center gap-3 border-b bg-destructive/10 px-4 py-2 text-sm" role="status">
	{#if take.kind === 'recording'}
		<span class="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive" aria-hidden="true"></span>
		<Elapsed since={take.startedAt} class="shrink-0 font-medium" />
		{#if dictation.silent()}
			<span class="min-w-0 flex-1 truncate text-destructive">No sound from the microphone. Is it muted?</span>
		{:else}
			<LevelMeter level={dictation.level()} class="flex-1 text-destructive" />
		{/if}
		<Button variant="destructive" size="sm" onclick={() => perform('toggle-recording')}>
			<SquareIcon class="fill-current" />
			Stop
			<kbd class="font-sans text-xs opacity-70">{dictation.keys().toggle}</kbd>
		</Button>
	{:else}
		<Spinner class="text-muted-foreground" />
		<span class="text-muted-foreground">
			{take.kind === 'starting' ? 'Starting the microphone' : 'Saving the recording'}
		</span>
	{/if}
</div>
{:else if unrecorded}
	<div class="flex items-center gap-3 border-b px-4 py-2">
		<ResultNote shown={unrecorded} class="flex-1" />
		<IconButton label="Dismiss" variant="ghost" size="sm" onclick={() => dictation.dismiss()}>
			<XIcon />
		</IconButton>
	</div>
{/if}
