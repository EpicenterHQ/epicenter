<!--
	Home's recorder, as one card. The microphone is the button, centred
	under a soft light, and the voice ripples out from both sides of it
	(`VoiceWave`). Under it, one sentence says what to do now; recording,
	the light turns red and brightens with the voice, the clock takes the
	sentence's place, and a Stop button appears. A strip under that holds
	the microphone it records from. What became of a take is on its
	recording, below the card.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Spinner } from '#lib/components/ui/spinner/index.ts';
	import SquareIcon from '@lucide/svelte/icons/square';
	import studioMicrophone from '#lib/assets/studio-microphone.png';
	import { getDictation } from '#lib/dictation-view.ts';
	import { loudness } from '#lib/loudness.ts';
	import Elapsed from '../Elapsed.svelte';
	import Key from './Key.svelte';
	import MicrophoneSelect from './MicrophoneSelect.svelte';
	import VoiceWave from './VoiceWave.svelte';

	const dictation = getDictation();
	const { perform } = dictation;
	const take = $derived(dictation.take());
	const keys = $derived(dictation.keys());
	const busy = $derived(take.kind === 'opening' || take.kind === 'closing');
	const live = $derived(take.kind === 'listening');
	const level = $derived(take.kind === 'listening' ? take.level : 0);
</script>

<section
	class="relative overflow-hidden rounded-xl bg-card text-card-foreground shadow-xs ring-1 ring-foreground/10"
	aria-label="Recorder"
>
	<!-- The light behind the microphone: blue at rest, red and as bright as the voice while recording. -->
	<div
		class="pointer-events-none absolute inset-x-0 top-0 h-64 transition-opacity duration-150 motion-reduce:transition-none"
		style:opacity={live ? 0.35 + loudness(level) * 0.65 : 1}
		style:background="radial-gradient(70% 90% at 50% 0%, color-mix(in oklch, var({live
			? '--destructive'
			: '--sidebar-primary'}) {live ? 45 : 38}%, transparent), transparent)"
		aria-hidden="true"
	></div>

	<div class="relative flex flex-col items-center gap-3 px-5 pt-7 pb-6 text-center">
		<VoiceWave
			level={() => level}
			active={live}
			class={live ? 'text-destructive' : 'text-foreground/20'}
		>
			<button
				type="button"
				class="flex size-28 shrink-0 items-center justify-center rounded-full transition-transform hover:brightness-110 active:scale-95 disabled:opacity-60 motion-reduce:transition-none"
				aria-label={live ? 'Stop recording' : 'Start recording'}
				disabled={busy}
				onclick={() => perform('toggle-recording')}
			>
				<img src={studioMicrophone} alt="" class="size-24 drop-shadow-lg" />
			</button>
		</VoiceWave>

		<div class="flex min-h-16 flex-col items-center gap-1.5" role="status">
			{#if take.kind === 'listening'}
				<Elapsed since={take.startedAt} class="text-3xl leading-none font-semibold tabular-nums" />
				{#if take.silent}
					<p class="text-sm text-destructive">No sound from the microphone. Is it muted?</p>
				{:else}
					<p class="text-sm text-muted-foreground">
						{#if take.trigger === 'hold' && keys.hold}
							Let go of <Key keys={keys.hold} /> to finish
						{:else if keys.toggle}
							Press <Key keys={keys.toggle} /> again to finish
						{:else}
							Press Stop to finish
						{/if}
					</p>
				{/if}
			{:else if busy}
				<p class="flex items-center gap-2 text-2xl font-semibold">
					<Spinner class="size-4 text-muted-foreground" />
					{take.kind === 'opening' ? 'Starting the microphone' : 'Saving the recording'}
				</p>
			{:else}
				{#if keys.toggle}
					<p class="text-2xl font-semibold">Press <Key keys={keys.toggle} /> and start talking</p>
					<p class="text-sm text-muted-foreground">
						Works from any app. Press again, and the text is on your clipboard.
						{#if keys.hold}Or hold <Key keys={keys.hold} /> while you talk.{/if}
					</p>
				{:else}
					<p class="text-2xl font-semibold">Press the microphone and start talking</p>
					<p class="text-sm text-muted-foreground">
						Press it again, and the text is on your clipboard.
						{#if keys.hold}Or hold <Key keys={keys.hold} /> while you talk.{/if}
					</p>
				{/if}
			{/if}
		</div>

		{#if take.kind === 'listening' && take.trigger === 'toggle'}
			<Button
				variant="outline"
				size="sm"
				class="rounded-full"
				onclick={() => perform('toggle-recording')}
			>
				<SquareIcon class="fill-destructive text-destructive" />
				Stop
			</Button>
		{/if}
	</div>

	<div class="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-3 py-1.5">
		<MicrophoneSelect compact disabled={take.kind !== 'idle'} />
	</div>
</section>
