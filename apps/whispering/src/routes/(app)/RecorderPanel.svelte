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
		buttonStyles,
		CommandTrigger,
		Shortcut,
		Spinner,
	} from '@epicenter/ui';
	import SquareIcon from '@lucide/svelte/icons/square';

	import { recordingCommands } from '#lib/actions.ts';
	import studioMicrophone from '#lib/assets/studio-microphone.png';
	import { commands } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { loudness } from '#lib/loudness.ts';

	import Elapsed from '../Elapsed.svelte';
	import MicrophoneSelect from './MicrophoneSelect.svelte';
	import VoiceWave from './VoiceWave.svelte';

	let {
		denied,
		audioOnly,
		practice,
	}: { practice: boolean; denied: boolean; audioOnly: boolean } = $props();
	const dictation = getDictation();
	const microphone = $derived(dictation.microphone());
	const recorder = $derived(
		recordingCommands(microphone, commands.microphonePress),
	);
	const shortcut = $derived(dictation.shortcut());
	const busy = $derived(
		microphone.kind === 'opening' || microphone.kind === 'closing',
	);
	const live = $derived(microphone.kind === 'listening');
	const level = $derived(
		microphone.kind === 'listening' ? microphone.level : 0,
	);
</script>

<section class="card relative overflow-hidden" aria-label="Recorder">
	<!-- The light behind the microphone: blue at rest, red and as bright as the voice while recording. -->
	<div
		class="pointer-events-none absolute inset-x-0 top-0 h-64 transition-opacity duration-150 motion-reduce:transition-none"
		style:opacity={live ? 0.35 + loudness(level) * 0.65 : 1}
		style:background="radial-gradient(70% 90% at 50% 0%, color-mix(in oklch,
		var({live ? '--destructive' : '--sidebar-primary'}) {live ? 45 : 38}%,
		transparent), transparent)"
		aria-hidden="true"
	></div>

	<div
		class="relative flex flex-col items-center gap-3 px-5 pt-7 pb-6 text-center"
	>
		{#if practice && !busy}
			<p class="text-muted-foreground text-sm">Try saying</p>
			<p class="max-w-md text-xl font-medium tracking-tight">
				“Remind me to call Alex tomorrow.”
			</p>
		{/if}
		<VoiceWave
			level={() => level}
			active={live}
			class={live ? 'text-destructive' : 'text-foreground/20'}
		>
			{#key microphone.kind === 'listening' ? microphone.id : microphone.kind}
				<button
					type="button"
					class="flex size-28 shrink-0 items-center justify-center rounded-full transition-transform hover:brightness-110 active:scale-95 disabled:opacity-60 motion-reduce:transition-none"
					aria-label={live ? 'Stop recording' : 'Start recording'}
					disabled={busy || (denied && !live)}
					onclick={recorder.stop?.run ?? recorder.start?.run}
				>
					<img src={studioMicrophone} alt="" class="size-24 drop-shadow-lg" />
				</button>
			{/key}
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
						{#if shortcut}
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
			{:else if denied}
				<p class="text-xl font-semibold">Microphone access needed</p>
			{:else}
				<p class="text-2xl font-semibold">
					{audioOnly
						? 'Record audio only'
						: practice
							? 'Click the microphone'
							: 'Ready to dictate'}
				</p>
				{#if practice}
					<p class="text-muted-foreground text-sm">
						Speak, then click again to see your words.
					</p>
				{:else if shortcut}
					<p class="flex flex-wrap items-center justify-center gap-2 text-sm">
						<kbd data-slot="kbd-group" class="inline-flex items-center gap-1">
							{#each dictation.shortcutKeys() as key}
								<Shortcut label={key} />
							{/each}
						</kbd>
						<span>Press once to start, again to stop.</span>
					</p>
					<p class="text-muted-foreground text-sm">
						Use the shortcut in any app or click the microphone here.
					</p>
				{:else}
					<p class="text-muted-foreground text-sm">
						Click the microphone to start, then click again to stop.
					</p>
				{/if}
			{/if}
		</div>

		{#if recorder.stop}
			{#key recorder.stop.id}
				<CommandTrigger
					class={buttonStyles({ variant: 'outline' })}
					command={recorder.stop}
				>
					<SquareIcon class="fill-destructive text-destructive" />
					Stop
				</CommandTrigger>
			{/key}
		{/if}
	</div>

	<div
		class="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-3 py-1.5"
	>
		<MicrophoneSelect compact disabled={microphone.kind !== 'idle'} />
	</div>
</section>
