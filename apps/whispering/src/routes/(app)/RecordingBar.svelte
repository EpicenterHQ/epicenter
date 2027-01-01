<!--
	The strip at the top of any screen but Home while a recording starts, runs or
	saves: a clock, the microphone's live level, and Stop. When the
	microphone has sent no sound for a few seconds, it says so, so a muted
	microphone shows up while recording rather than in an empty transcript.
-->
<script lang="ts">
	import {
		buttonStyles,
		CommandTrigger,
		Shortcut,
		Spinner,
	} from '@epicenter/ui';
	import SquareIcon from '@lucide/svelte/icons/square';

	import { recordingCommands } from '#lib/actions.ts';
	import { getDictation } from '#lib/dictation-view.ts';

	import Elapsed from '../Elapsed.svelte';
	import LevelMeter from '../LevelMeter.svelte';

	const dictation = getDictation();
	const microphone = $derived(dictation.microphone());
	const recorder = $derived(recordingCommands(microphone, dictation.press));
</script>

<div
	class="bg-destructive/10 flex items-center gap-3 border-b px-4 py-2 text-sm"
	role="status"
>
	{#if microphone.kind === 'listening' && recorder.stop}
		<span
			class="bg-destructive size-2.5 shrink-0 animate-pulse rounded-full"
			aria-hidden="true"
		></span>
		<Elapsed since={microphone.startedAt} class="shrink-0 font-medium" />
		{#if microphone.silent}
			<span class="text-destructive min-w-0 flex-1 truncate"
				>No sound from the microphone. Is it muted?</span
			>
		{:else}
			<LevelMeter level={microphone.level} class="text-destructive flex-1" />
		{/if}
		{#key microphone.id}
			{#if recorder.cancel}
				<CommandTrigger
					class={buttonStyles({ variant: 'ghost' })}
					command={recorder.cancel}>Cancel</CommandTrigger
				>
			{/if}
			<CommandTrigger
				class={buttonStyles({ variant: 'destructive' })}
				command={recorder.stop}
			>
				<SquareIcon class="fill-current" />
				Stop
				{#if dictation.shortcut()}<Shortcut label={dictation.shortcut()} />{/if}
			</CommandTrigger>
		{/key}
	{:else}
		<Spinner />
		<span class="text-muted-foreground">
			{microphone.kind === 'opening'
				? 'Starting the microphone'
				: 'Saving the recording'}
		</span>
	{/if}
</div>
