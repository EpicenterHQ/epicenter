<!--
	Home: the recorder, or
	the first-run panel while the chosen model is not downloaded; anything
	dictation still needs, or one line naming what transcribes, whether recordings
	are cleaned up and where the text goes; and what you said last, to read and copy again, with the two recordings before it. Each
	says what became of it when that needs saying. Finding an older one is Recordings' job.
-->
<script lang="ts">
	import { Button } from '@epicenter/ui';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { createQuery } from '@tanstack/svelte-query';
	import { query } from 'wellcrafted/query';

	import { getDictation } from '#lib/dictation-view.ts';
	import { formatDuration, usage } from '#lib/feed.ts';
	import { copies } from '#lib/feedback.ts';
	import { modelDownloads } from '#lib/model-downloads.svelte.ts';
	import { app } from '#lib/queries.ts';
	import { showResult } from '#lib/result.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	import FirstRun from './FirstRun.svelte';
	import NeedsLine from './NeedsLine.svelte';
	import Page from './Page.svelte';
	import RecorderPanel from './RecorderPanel.svelte';
	import RecordingRow, { travelName } from './RecordingRow.svelte';
	import ResultAlert from './ResultAlert.svelte';

	const dictation = getDictation();
	const list = createQuery(() => query(app.recordings.list));
	const transcriber = createQuery(() => query(app.settings.transcriber));
	const settings = createQuery(() => query(app.settings.read));
	/** Newest first; the list arrives oldest first. */
	const recent = $derived((list.data ?? []).slice(-3).reverse());
	const latest = $derived(recent[0]);
	const original = $derived(latest && copies.original(latest));
	const latestShown = $derived(latest?.note && showResult(latest.note));
	const stats = $derived(usage(list.data ?? []));
	const chosen = $derived(transcriber.data);
	const models = createQuery(() => query(app.models.list));
	/** What transcribes, as the line under the recorder names it, linked to where it is chosen. */
	const transcribedBy = $derived.by(() => {
		if (chosen?.kind === 'server')
			return `${chosen.model} at ${new URL(chosen.baseUrl).host}`;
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
		dictation.microphone().kind === 'idle' &&
			dictation.needs().some((need) => need.need === 'model')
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

<Page
	title="Whispering"
	description="Speak in any app, and the text is on your clipboard."
>
	{#if missing}
		<FirstRun
			name={missing.name}
			description={missing.description}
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
			<p class="text-muted-foreground px-1 text-xs">
				{#if !unmet && transcribedBy}
					<a
						class="hover:text-foreground underline underline-offset-2"
						href={sectionHref('transcription')}>{transcribedBy}</a
					>&nbsp;·
				{/if}
				{#if settings.data}
					{@const model = settings.data['cleanup.model']}
					<a
						class="hover:text-foreground underline underline-offset-2"
						href="/cleanup"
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
		<section class="card flex flex-col gap-2 py-3" aria-labelledby="latest">
			<div class="flex flex-wrap items-center gap-x-2 px-4">
				<h2
					id="latest"
					class="text-muted-foreground flex-1 text-xs font-medium tracking-wide uppercase"
				>
					Latest
				</h2>
				<Button variant="link" href="/recordings">All recordings</Button>
			</div>

			{#if latest.text && latestShown?.tone !== 'busy'}
				<div
					class="flex flex-col gap-2 px-4"
					style:view-transition-name={travelName(latest.id)}
				>
					<p class="line-clamp-4 text-base leading-relaxed">{latest.text}</p>
					{#if latestShown && latestShown.tone !== 'good'}<ResultAlert
							shown={latestShown}
						/>{/if}
					<div class="text-muted-foreground flex items-center gap-2 text-xs">
						<a
							class="hover:text-foreground"
							href="/recordings?id={encodeURIComponent(latest.id)}"
						>
							{latest.at === null
								? ''
								: new Date(latest.at).toLocaleTimeString(undefined, {
										hour: 'numeric',
										minute: '2-digit',
									})}
							{#if latest.note?.durationMs}· {formatDuration(
									latest.note.durationMs,
								)}{/if}
						</a>
						<span class="ml-auto"></span>
						{#if original}
							<Button variant="ghost" command={original}
								><CopyIcon /> Copy original</Button
							>
						{/if}
						<Button variant="ghost" command={copies.text(latest)}
							><CopyIcon /> Copy</Button
						>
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

	{#if stats.words > 0}
		<p class="type-meta text-center tabular-nums">
			{stats.words.toLocaleString()}
			{stats.words === 1 ? 'word' : 'words'} over
			{stats.days.toLocaleString()}
			{stats.days === 1 ? 'day' : 'days'}
			{#if stats.wordsPerMinute !== undefined}
				· {stats.wordsPerMinute.toLocaleString()} words a minute
			{/if}
		</p>
	{/if}
</Page>
