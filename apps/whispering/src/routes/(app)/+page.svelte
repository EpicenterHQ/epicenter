<!-- Home follows the current model and permissions, including changes made outside the app. -->
<script lang="ts">
	import { Button, buttonStyles } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { query } from 'wellcrafted/query';

	import { browserEndpoint } from '#lib/browser-endpoint.svelte.ts';
	import { destination } from '#lib/browser-preferences.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { formatDuration, recentRecordings, usage } from '#lib/feed.ts';
	import { copies } from '#lib/feedback.ts';
	import { app } from '#lib/queries.ts';
	import { recordings as library } from '#lib/recordings.ts';
	import { showResult } from '#lib/result.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	import NeedsLine from './NeedsLine.svelte';
	import Page from './Page.svelte';
	import RecorderPanel from './RecorderPanel.svelte';
	import RecordingRow, { travelName } from './RecordingRow.svelte';
	import ResultAlert from './ResultAlert.svelte';

	const dictation = getDictation();
	const list = createQuery(() => query(app.recordings.list));
	const historyError = $derived(list.error?.message ?? list.data?.error);
	const recordings = $derived(historyError ? [] : (list.data?.rows ?? []));
	const transcriber = createQuery(() => ({
		...query(app.settings.transcriber),
		enabled: library.desktop,
	}));
	const settings = createQuery(() => ({
		...query(app.settings.read),
		enabled: library.desktop,
	}));
	const epicenter = createQuery(() => ({
		...query(app.epicenter.status),
		enabled: library.desktop,
	}));
	/** Newest first; the list arrives oldest first. */
	const recent = $derived(recentRecordings(recordings));
	const latest = $derived(recent[0]);
	const original = $derived(latest && copies.original(latest));
	const latestShown = $derived(latest?.note && showResult(latest.note));
	const stats = $derived(usage(recordings));
	const chosen = $derived(transcriber.data);
	const models = createQuery(() => ({
		...query(app.models.list),
		enabled: library.desktop,
	}));
	/** What transcribes, as the line under the recorder names it, linked to where it is chosen. */
	const transcribedBy = $derived.by(() => {
		if (chosen?.kind === 'server')
			return `${chosen.model} at ${new URL(chosen.baseUrl).host}`;
		if (chosen?.kind !== 'local') return undefined;
		const model = models.data?.find((model) => model.id === chosen.model);
		return model ? `${model.name} on this device` : undefined;
	});
	const audioOnly = $derived(
		dictation.needs().some(({ need }) => need === 'server' || need === 'model'),
	);
	const denied = $derived(
		dictation.needs().some(({ need }) => need === 'microphone'),
	);
	const pasteBlocked = $derived(
		dictation.needs().some(({ need }) => need === 'accessibility'),
	);
</script>

<svelte:head><title>Whispering</title></svelte:head>

<Page
	title="Home"
	description="Start a recording here or copy a recent transcript."
>
	<div class="flex flex-col gap-3">
		<RecorderPanel {denied} {audioOnly} />
		{#if library.desktop}
			<NeedsLine />
		{:else}
			{@const server = destination(browserEndpoint.url)}
			<div class="text-muted-foreground text-center text-sm">
				{#if server}
					Open a recording to transcribe it with
					<a class="underline" href={sectionHref('dictation')}
						>{new URL(server).host}</a
					>.
				{:else}
					Write a transcript in History or
					<a class="underline" href={sectionHref('dictation')}
						>set up transcription</a
					>.
				{/if}
			</div>
		{/if}
		<div
			class="text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-1 text-xs"
		>
			{#if !audioOnly && transcribedBy}
				<a
					class="hover:text-foreground underline-offset-2 hover:underline"
					href={sectionHref('dictation')}>{transcribedBy}</a
				>
			{/if}
			{#if settings.data && !audioOnly}
				{@const cleanup = settings.data['cleanup.provider']}
				{@const model = settings.data['cleanup.model']}
				{@const reconnect =
					cleanup === 'epicenter' &&
					epicenter.data?.metadata?.intelligence?.state !== 'active'}
				<a
					class="hover:text-foreground underline-offset-2 hover:underline"
					href={sectionHref(reconnect ? 'account' : 'dictation')}
				>
					{#if reconnect}
						Connect Intelligence
					{:else if cleanup === 'epicenter'}
						Epicenter cleanup
					{:else if cleanup === 'server'}
						{model ? `Cleanup with ${model}` : 'Set up cleanup'}
					{:else}
						Cleanup off
					{/if}
				</a>
				{#if !pasteBlocked}
					<a
						class="hover:text-foreground underline-offset-2 hover:underline"
						href={sectionHref('output')}
					>
						{settings.data['output.paste'] ? 'Auto paste on' : 'Clipboard only'}
					</a>
				{/if}
			{/if}
		</div>
	</div>
	{#if library.desktop}
		<div class="text-center">
			<a class={buttonStyles({ variant: 'link' })} href="/?intro"
				>{audioOnly ? 'Set up dictation' : 'Try the introduction'}</a
			>
		</div>
	{/if}

	{#if historyError}
		<p class="text-center text-sm" role="alert">
			Could not read saved recordings. {library.desktop ? '' : historyError}
			<a class={buttonStyles({ variant: 'link' })} href="/recordings"
				>View history</a
			>
		</p>
	{:else if latest}
		<section class="card flex flex-col gap-2 py-3" aria-labelledby="latest">
			<div class="flex flex-wrap items-center gap-x-2 px-4">
				<h2
					id="latest"
					class="text-muted-foreground flex-1 text-xs font-medium tracking-wide uppercase"
				>
					Latest
				</h2>
				<a class={buttonStyles({ variant: 'link' })} href="/recordings">
					View history
				</a>
			</div>

			{#if latest.text && latestShown?.tone !== 'busy'}
				<div
					class="flex flex-col gap-2 px-4"
					style:view-transition-name={travelName(latest.id)}
				>
					<p
						class="line-clamp-4 text-base leading-relaxed wrap-anywhere whitespace-pre-wrap"
					>
						{latest.text}
					</p>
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
						{#if original}<Button variant="ghost" command={original} />{/if}
						<Button
							variant="ghost"
							command={{ ...copies.text(latest), label: 'Copy' }}
						/>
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
