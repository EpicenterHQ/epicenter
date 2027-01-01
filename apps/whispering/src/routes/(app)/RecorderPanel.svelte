<!--
	Home's recorder, as one card. The microphone is the button, centred
	under a soft light, and the voice ripples out from both sides of it
	(`VoiceWave`). Under it, the ready state shows the available controls. While recording,
	the light turns red and brightens with the voice, the clock takes the
	sentence's place, and a Stop button appears. A strip under that holds
	the microphone it records from. What became of a recording is on
	its row, below the card.
-->
<script lang="ts">
	import {
		Button,
		buttonStyles,
		cn,
		CommandTrigger,
		Shortcut,
		Spinner,
	} from '@epicenter/ui';
	import SquareIcon from '@lucide/svelte/icons/square';

	import { recordingCommands } from '#lib/actions.ts';
	import studioMicrophone from '#lib/assets/studio-microphone.png';
	import { getDictation } from '#lib/dictation-view.ts';
	import { loudness } from '#lib/loudness.ts';
	import { recordings } from '#lib/recordings.ts';

	import Elapsed from '../Elapsed.svelte';
	import MicrophoneSelect from './MicrophoneSelect.svelte';
	import VoiceWave from './VoiceWave.svelte';

	let {
		denied,
		audioOnly,
		practice,
	}: {
		practice?: { start: () => void; pending: boolean };
		denied: boolean;
		audioOnly: boolean;
	} = $props();
	const dictation = getDictation();
	const microphone = $derived(dictation.microphone());
	const recorder = $derived(recordingCommands(microphone, dictation.press));
	const shortcut = $derived(dictation.shortcut());
	const busy = $derived(
		microphone.kind === 'opening' || microphone.kind === 'closing',
	);
	const live = $derived(microphone.kind === 'listening');
	const level = $derived(
		microphone.kind === 'listening' ? microphone.level : 0,
	);
</script>

<section
	class="relative overflow-hidden rounded-xl"
	class:card={!practice}
	aria-label="Recorder"
>
	<!-- Home uses the original blue glow. Emerald belongs to the introduction. -->
	<div
		class="pointer-events-none absolute inset-x-0 top-0 h-64 transition-opacity duration-150 motion-reduce:transition-none"
		style:opacity={live ? 0.35 + loudness(level) * 0.65 : 1}
		style:background="radial-gradient(70% 90% at 50% 0%, color-mix(in oklch,
		var({live
			? '--destructive'
			: practice
				? '--color-emerald-500'
				: '--sidebar-primary'}) {live ? 45 : 38}%, transparent), transparent)"
		aria-hidden="true"
	></div>

	<div
		class="relative flex flex-col items-center gap-3 px-5 pt-7 pb-6 text-center"
	>
		<VoiceWave
			level={() => level}
			active={live}
			class={live ? 'text-destructive' : 'text-foreground/20'}
		>
			{#if practice}
				<img src={studioMicrophone} alt="" class="size-24 drop-shadow-lg" />
			{:else}
				{#key microphone.kind === 'listening' ? microphone.id : microphone.kind}
					<button
						type="button"
						class="flex size-28 shrink-0 items-center justify-center rounded-full transition-transform hover:brightness-110 active:scale-95 disabled:opacity-60 motion-reduce:transition-none"
						aria-label={live ? 'Stop recording' : 'Start recording'}
						disabled={busy || (!live && denied)}
						onclick={recorder.stop?.run ?? recorder.start?.run}
					>
						<img src={studioMicrophone} alt="" class="size-24 drop-shadow-lg" />
					</button>
				{/key}
			{/if}
		</VoiceWave>

		<div class="flex min-h-16 flex-col items-center gap-1.5" role="status">
			{#if microphone.kind === 'listening'}
				<Elapsed
					since={microphone.startedAt}
					class="text-3xl leading-none font-semibold tabular-nums"
				/>
				{#if microphone.silent}
					<p class="text-destructive text-sm">
						No sound from the microphone. Is it muted?
					</p>
				{:else}
					<p class="text-muted-foreground text-sm">
						{#if shortcut && !practice}
							Press <Shortcut label={shortcut} /> again to finish
						{:else}
							Press Stop to finish
						{/if}
					</p>
				{/if}
			{:else if busy}
				<p class="flex items-center gap-2 text-2xl font-semibold">
					<Spinner />
					{microphone.kind === 'opening'
						? 'Starting the microphone'
						: 'Saving the recording'}
				</p>
				{#if microphone.kind === 'opening'}
					<p class="text-muted-foreground text-sm">
						If prompted, allow microphone access to start recording.
					</p>
				{/if}
			{:else if practice?.pending}
				<Spinner /> Preparing your words…
			{:else if denied}
				<p class="text-xl font-semibold">Microphone access needed</p>
			{:else if practice}
				<Button
					class="h-12 px-8 text-base"
					command={{ label: 'Start recording', run: practice.start }}
				/>
			{:else}
				{#if audioOnly}
					<p class="text-xl font-semibold">Record audio only</p>
				{/if}
				<p class="text-2xl font-semibold text-balance">
					{#if shortcut}
						Press
						<kbd
							data-slot="kbd-group"
							class="inline-flex max-w-full flex-wrap justify-center gap-1 align-middle [&_kbd]:h-6 [&_kbd]:min-w-6 [&_kbd]:text-base"
						>
							{#each dictation.shortcutKeys() as key}
								<Shortcut label={key} />
							{/each}
						</kbd>
					{:else}
						Click the microphone
					{/if}
					and start talking
				</p>
				<p class="text-muted-foreground text-sm">
					{shortcut
						? 'Works in any app. Press again to stop.'
						: 'Click again to stop.'}
				</p>
			{/if}
		</div>

		{#if recorder.stop}
			{#key recorder.stop.id}
				<div class="flex flex-wrap items-center justify-center gap-2">
					<CommandTrigger
						class={cn(
							buttonStyles({ variant: practice ? 'destructive' : 'outline' }),
							practice && 'h-12 px-8 text-base',
						)}
						command={recorder.stop}
					>
						<SquareIcon
							class="text-destructive fill-current"
							aria-hidden="true"
						/>
						{recorder.stop.label}
					</CommandTrigger>
					{#if !practice && recorder.cancel}
						<CommandTrigger
							class={buttonStyles({ variant: 'ghost' })}
							command={recorder.cancel}
						>
							Cancel{#if dictation.cancelShortcut()}<Shortcut
									label={dictation.cancelShortcut()}
								/>{/if}
						</CommandTrigger>
					{/if}
				</div>
			{/key}
		{/if}
	</div>

	{#if recordings.desktop}
		<div
			class="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-3 py-1.5"
		>
			<MicrophoneSelect compact disabled={microphone.kind !== 'idle'} />
		</div>
	{:else}
		<p class="text-muted-foreground border-t px-4 py-3 text-center text-sm">
			{live
				? 'Keep this tab open until you stop and save.'
				: 'Audio and transcripts stay in this browser unless you choose to send them.'}
		</p>
	{/if}
</section>
