<!--
	Development only: every state a recording can show, at once, from plain data
	(`result-samples.ts`). The pill, the result alert and a
	recording's line are the real components; nothing here records, transcribes or
	touches dictation. The layout shows it at `/?states` and a release
	build has no trace of it.
-->
<script lang="ts">
	import { Badge } from '@epicenter/ui';

	import {
		FAILURE_SAMPLES,
		microphoneSamples,
		RECORDING_SAMPLES,
		type RecordingSample,
	} from '#lib/result-samples.ts';
	import type { Listed_Serialize as Listed } from '#lib/bindings.gen.ts';
	import { showFailure, showResult } from '#lib/result.ts';

	import Pill from '../Pill.svelte';
	import Page from './Page.svelte';
	import RecordingRow from './RecordingRow.svelte';
	import ResultAlert from './ResultAlert.svelte';

	const now = Date.now();
	const microphones = microphoneSamples(now - 17_000);

	/** A level that moves like speech, so the meter can be judged. */
	let level = $state(0);
	$effect(() => {
		const timer = setInterval(() => (level = 0.02 + Math.random() * 0.3), 80);
		return () => clearInterval(timer);
	});

	/** The sample as the list would read it from its files. */
	const savedOf = ({ label, recording, text }: RecordingSample): Listed => ({
		id: label,
		at: now,
		note: recording,
		text,
		audio: true,
	});

	/** What each sample shows: every recording, then every press that made none. */
	const shownSamples = [
		...RECORDING_SAMPLES.map((sample) => ({
			label: sample.label,
			shown: showResult(sample.recording),
			sample,
		})),
		...FAILURE_SAMPLES.map(({ label, failure }) => ({
			label,
			shown: showFailure(failure),
			sample: undefined,
		})),
	];
</script>

{#snippet heading(text: string)}
	<h2 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
		{text}
	</h2>
{/snippet}

<svelte:head><title>Every state · Whispering</title></svelte:head>

<Page
	title="Every state"
	description="Development only. Made-up recordings, drawn by the real components."
	class="max-w-5xl"
>
	<section class="flex flex-col gap-3" aria-label="Pill">
		{@render heading(
			'The pill. The window grows upward for a live transcript.',
		)}
		<div
			class="grid grid-cols-[repeat(auto-fill,16rem)] justify-center gap-x-8 gap-y-4 rounded-lg bg-linear-to-br from-sky-200 via-neutral-300 to-neutral-600 p-6"
		>
			<div class="flex flex-col gap-1">
				<span class="text-xs text-neutral-800">Live transcription</span>
				<Pill
					microphone={{
						kind: 'listening',
						id: 'sample',
						level,
						silent: false,
						startedAt: now - 17_000,
					}}
					preview={{
						id: 'sample',
						committed: 'We can meet on Friday ',
						tentative: 'after lunch.',
					}}
				/>
			</div>
			{#each microphones as { label, microphone } (label)}
				<div class="flex flex-col gap-1">
					<span class="text-xs text-neutral-800">{label}</span>
					<div
						class="flex h-10 w-64 items-center justify-center outline-1 outline-neutral-800/30 outline-dashed"
					>
						<Pill
							microphone={microphone.kind === 'listening'
								? { ...microphone, level }
								: microphone}
						/>
					</div>
				</div>
			{/each}
			{#each shownSamples as { label, shown } (label)}
				<div class="flex flex-col gap-1">
					<span class="text-xs text-neutral-800">{label}</span>
					<div
						class="flex h-10 w-64 items-center justify-center outline-1 outline-neutral-800/30 outline-dashed"
					>
						<Pill microphone={{ kind: 'idle' }} {shown} />
					</div>
				</div>
			{/each}
		</div>
	</section>

	<section class="flex flex-col gap-3" aria-label="Main window">
		{@render heading(
			'The main window: the alert, the banner over every screen, and the line in a list with its note',
		)}
		{#each shownSamples as { label, shown, sample } (label)}
			<div class="card flex flex-col gap-2 px-4 py-3">
				<div class="text-muted-foreground flex items-center gap-2 text-xs">
					<span class="font-mono">{label}</span>
					<Badge>{shown.tone}</Badge>
				</div>
				<ResultAlert {shown} />
				<ResultAlert {shown} ondismiss={() => {}} banner />
				<!-- A press that made no recording has no row. -->
				{#if sample}
					<RecordingRow
						recording={savedOf(sample)}
						copy
						class="border border-dashed"
					/>
				{/if}
			</div>
		{/each}
	</section>
</Page>
