<!--
	Home: how much has been dictated, once there is any; the recorder, or
	the first-run panel while the chosen model is not downloaded; anything
	dictation still needs, or one line naming what transcribes, whether recordings
	are cleaned up and where the text goes; and what you said last, to read and copy again, with the two recordings before it. Each
	says what became of it when that needs saying. Finding an older one is Recordings' job.
-->
<script lang="ts">
	import { Button } from '@epicenter/ui';
	import { CopyButton } from '#lib/components/ui/copy-button/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { getDictation } from '#lib/dictation-view.ts';
	import { formatDuration, usage } from '#lib/feed.ts';
	import { modelDownloads } from '#lib/model-downloads.svelte.ts';
	import { modelsQueries, recordingsQueries, settingsQueries } from '#lib/queries.ts';
	import { sectionHref } from '#lib/settings-sections.ts';
	import { showResult } from '#lib/result.ts';
	import FirstRun from './FirstRun.svelte';
	import NeedsLine from './NeedsLine.svelte';
	import Page from './Page.svelte';
	import RecorderPanel from './RecorderPanel.svelte';
	import RecordingRow, { travelName } from './RecordingRow.svelte';
	import ResultAlert from './ResultAlert.svelte';

	const dictation = getDictation();
	const list = createQuery(() => recordingsQueries.list());
	const transcriber = createQuery(() => settingsQueries.transcriber());
	const settings = createQuery(() => settingsQueries.read());
	/** Newest first; the list arrives oldest first. */
	const recent = $derived((list.data ?? []).slice(-3).reverse());
	const latest = $derived(recent[0]);
	const latestShown = $derived(latest?.note && showResult(latest.note));
	const stats = $derived(usage(list.data ?? []));
	const chosen = $derived(transcriber.data);
	const models = createQuery(() => modelsQueries.list());
	/** What transcribes, as the line under the recorder names it, linked to where it is chosen. */
	const transcribedBy = $derived.by(() => {
		if (chosen?.kind === 'server') return `${chosen.model} at ${new URL(chosen.baseUrl).host}`;
		if (chosen?.kind !== 'local') return undefined;
		const model = models.data?.find((model) => model.id === chosen.model);
		return model ? `${model.name} on this computer` : undefined;
	});
	const unmet = $derived(dictation.needs().length > 0);

	/**
	 * The model to download first: the chosen one, while it is missing and
	 * nothing records. A recording started by the shortcut still shows the recorder.
	 */
	const missing = $derived(
		dictation.microphone().kind === 'idle' && dictation.needs().some((need) => need.need === 'model')
			? models.data?.find((model) => model.id === chosen?.model)
			: undefined,
	);
	let downloadError = $state<string>();

	async function download(id: string) {
		downloadError = undefined;
		const { error } = await modelDownloads.start(id);
		downloadError = error?.message;
	}
</script>

<svelte:head><title>Whispering</title></svelte:head>

<Page title="Whispering" description="Speak in any app, and the text is on your clipboard.">
	{#if stats.words > 0}
		<dl class="grid grid-cols-3 gap-3">
			{#each [
				{ label: stats.days === 1 ? 'day' : 'days', value: stats.days.toLocaleString() },
				{ label: stats.words === 1 ? 'word' : 'words', value: stats.words.toLocaleString() },
				{ label: 'words a minute', value: stats.wordsPerMinute?.toLocaleString() ?? '–' },
			] as stat (stat.label)}
				<div class="flex flex-col gap-0.5 rounded-xl bg-card px-4 py-3 shadow-xs ring-1 ring-foreground/10">
					<dd class="text-2xl font-semibold tabular-nums">{stat.value}</dd>
					<dt class="text-xs text-muted-foreground">{stat.label}</dt>
				</div>
			{/each}
		</dl>
	{/if}

	{#if missing}
		<FirstRun
			name={missing.name}
			sizeBytes={missing.sizeBytes}
			share={modelDownloads.share(missing.id)}
			error={downloadError}
			ondownload={() => download(missing.id)}
		/>
	{:else}
		<div class="flex flex-col gap-2">
			<RecorderPanel />
			{#if unmet}<NeedsLine />{/if}
			<!-- One line, which wraps where it must. Each dot is tied to the part before it, so no line starts with one. -->
			<p class="px-1 text-xs text-muted-foreground">
				{#if !unmet && transcribedBy}
					<a class="underline underline-offset-2 hover:text-foreground" href={sectionHref('transcription')}>{transcribedBy}</a>&nbsp;·
				{/if}
				{#if settings.data}
					{@const model = settings.data['cleanup.model']}
					<a class="underline underline-offset-2 hover:text-foreground" href="/cleanup"
						>{!model
							? 'Not cleaned up'
							: settings.data['cleanup.enabled']
								? `Cleaned up by ${model}`
								: 'Clean up is off'}</a
					>{#if !unmet && transcribedBy}&nbsp;·{/if}
				{/if}
				{#if !unmet && transcribedBy}Copies to the clipboard{/if}
			</p>
		</div>
	{/if}

	{#if latest}
		<section
			class="flex flex-col gap-2 rounded-xl bg-card py-3 text-card-foreground shadow-xs ring-1 ring-foreground/10"
			aria-labelledby="latest"
		>
			<div class="flex flex-wrap items-center gap-x-2 px-4">
				<h2 id="latest" class="flex-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
					Latest
				</h2>
				<Button variant="plain" class="h-auto px-1 text-xs underline-offset-4 hover:underline" href="/recordings">All recordings</Button>
			</div>

			{#if latest.text && latestShown?.tone !== 'busy'}
				<div class="flex flex-col gap-2 px-4" style:view-transition-name={travelName(latest.id)}>
					<p class="line-clamp-4 text-base leading-relaxed">{latest.text}</p>
					{#if latestShown && latestShown.tone !== 'good'}<ResultAlert shown={latestShown} />{/if}
					<div class="flex items-center gap-2 text-xs text-muted-foreground">
						<a class="hover:text-foreground" href="/recordings?id={encodeURIComponent(latest.id)}">
							{latest.at === null ? '' : new Date(latest.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
							{#if latest.note?.durationMs}· {formatDuration(latest.note.durationMs)}{/if}
						</a>
						<span class="ml-auto"></span>
						{#if latest.note?.original}
							<CopyButton text={latest.note.original} size="sm" variant="ghost">Use original</CopyButton>
						{/if}
						<CopyButton text={latest.text} size="sm" variant="ghost">Copy</CopyButton>
					</div>
				</div>
			{:else}
				<RecordingRow recording={latest} travel />
			{/if}

			{#if recent.length > 1}
				<div class="flex flex-col border-t px-1 pt-2">
					{#each recent.slice(1) as recording (recording.id)}
						<RecordingRow {recording} copy travel />
					{/each}
				</div>
			{/if}
		</section>
	{/if}
</Page>
