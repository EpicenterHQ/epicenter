<!--
	The strip at the top of any screen but Home while a recording starts, runs or
	saves: a clock, the microphone's live level, and Stop. When the
	microphone has sent no sound for a few seconds, it says so, so a muted
	microphone shows up while recording rather than in an empty transcript.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Spinner } from '#lib/components/ui/spinner/index.ts';
	import SquareIcon from '@lucide/svelte/icons/square';
	import { getDictation } from '#lib/dictation-view.ts';
	import Elapsed from '../Elapsed.svelte';
	import LevelMeter from '../LevelMeter.svelte';

	const dictation = getDictation();
	const { perform } = dictation;
	const microphone = $derived(dictation.microphone());
</script>

<div class="flex items-center gap-3 border-b bg-destructive/10 px-4 py-2 text-sm" role="status">
	{#if microphone.kind === 'listening'}
		<span class="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive" aria-hidden="true"></span>
		<Elapsed since={microphone.startedAt} class="shrink-0 font-medium" />
		{#if microphone.silent}
			<span class="min-w-0 flex-1 truncate text-destructive">No sound from the microphone. Is it muted?</span>
		{:else}
			<LevelMeter level={microphone.level} class="flex-1 text-destructive" />
		{/if}
		<Button variant="destructive" size="sm" onclick={() => perform('toggle-recording')}>
			<SquareIcon class="fill-current" />
			Stop
			<kbd class="font-sans text-xs opacity-70">{dictation.shortcut()}</kbd>
		</Button>
	{:else}
		<Spinner class="text-muted-foreground" />
		<span class="text-muted-foreground">
			{microphone.kind === 'opening' ? 'Starting the microphone' : 'Saving the recording'}
		</span>
	{/if}
</div>
