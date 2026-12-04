<!--
	Development only: every state a take can show, at once, from plain data
	(`take-result-samples.ts`). The pill, the result alert and note and a
	recording's line are the real components; nothing here records, transcribes or
	touches dictation. The layout shows it at `/?states` and a release
	build has no trace of it.
-->
<script lang="ts">
	import { Badge } from '@epicenter/ui/badge';
	import type { Recording } from '#lib/data/recordings.ts';
	import { showResult } from '#lib/take-result.ts';
	import { RESULT_SAMPLES, type ResultSample, takeSamples } from '#lib/take-result-samples.ts';
	import Pill from '../Pill.svelte';
	import Page from './Page.svelte';
	import RecordingRow from './RecordingRow.svelte';
	import ResultAlert from './ResultAlert.svelte';
	import ResultNote from './ResultNote.svelte';

	const now = Date.now();
	const takes = takeSamples(now - 17_000);

	/** A level that moves like speech, so the meter can be judged. */
	let level = $state(0);
	$effect(() => {
		const timer = setInterval(() => (level = 0.02 + Math.random() * 0.3), 80);
		return () => clearInterval(timer);
	});

	/** A recording such a take would leave: text only when it was delivered. */
	const recordingOf = ({ label, result }: ResultSample): Recording => ({
		id: label,
		at: new Date(now),
		durationMs: 17_000,
		transcript: result.kind === 'delivered' ? 'Remind me to send the invoice before Friday.' : '',
		original: undefined,
		audio: `recordings/${label}.webm`,
	});
</script>

{#snippet heading(text: string)}
	<h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">{text}</h2>
{/snippet}

<svelte:head><title>Every state · Whispering</title></svelte:head>

<Page title="Every state" description="Development only. Made-up takes, drawn by the real components." class="max-w-5xl">
	<section class="flex flex-col gap-3" aria-label="Pill">
		{@render heading("The pill. Each dashed box is the pill's whole window, 256 by 40.")}
		<div
			class="grid grid-cols-[repeat(auto-fill,16rem)] justify-center gap-x-8 gap-y-4 rounded-lg bg-linear-to-br from-sky-200 via-neutral-300 to-neutral-600 p-6"
		>
			{#each takes as { label, take, silent } (label)}
				<div class="flex flex-col gap-1">
					<span class="text-xs text-neutral-800">{label}</span>
					<div class="flex h-10 w-64 items-center justify-center outline-1 outline-neutral-800/30 outline-dashed">
						<Pill {take} {level} {silent} />
					</div>
				</div>
			{/each}
			{#each RESULT_SAMPLES as { label, result } (label)}
				<div class="flex flex-col gap-1">
					<span class="text-xs text-neutral-800">{label}</span>
					<div class="flex h-10 w-64 items-center justify-center outline-1 outline-neutral-800/30 outline-dashed">
						<Pill take={{ kind: 'idle' }} shown={showResult(result)} />
					</div>
				</div>
			{/each}
		</div>
	</section>

	<section class="flex flex-col gap-3" aria-label="Main window">
		{@render heading('The main window: the alert, the banner over every screen, the note under a line, and the line in a list')}
		{#each RESULT_SAMPLES as sample (sample.label)}
			{@const shown = showResult(sample.result)}
			<div class="flex flex-col gap-2 rounded-xl bg-card px-4 py-3 shadow-xs ring-1 ring-foreground/10">
				<div class="flex items-center gap-2 text-xs text-muted-foreground">
					<span class="font-mono">{sample.label}</span>
					<Badge variant="outline">{shown.tone}</Badge>
				</div>
				<ResultAlert {shown} />
				<ResultAlert {shown} ondismiss={() => {}} class="rounded-none border-0 border-b" />
				<ResultNote {shown} />
				<RecordingRow recording={recordingOf(sample)} result={sample.result} copy class="border border-dashed" />
			</div>
		{/each}
	</section>
</Page>
