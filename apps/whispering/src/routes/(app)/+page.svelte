<!-- Home follows the current model and permissions, including changes made outside the app. -->
<script lang="ts">
	import { Button, Shortcut } from '@epicenter/ui';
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
	const epicenter = createQuery(() => query(app.epicenter.status));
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

	/**
	 * The model to download first: the chosen one, while it is missing and
	 * nothing records. A recording started by the shortcut still shows the recorder.
	 */
	const missing = $derived(
		dictation.microphone().kind === 'idle' &&
			chosen?.kind === 'local' &&
			dictation.needs().some((need) => need.need === 'model')
			? models.data?.find((model) => model.id === chosen?.model)
			: undefined,
	);
	// Only celebrate a recording made here. Existing history, retries and
	// background imports must never look like a new first sentence.
	const learning = $derived(
		list.data !== undefined && !list.data.some((item) => item.text.trim()),
	);
	let attempt = $state<string>();
	$effect(() => {
		const mic = dictation.microphone();
		if (mic.kind === 'listening') attempt = learning ? mic.id : undefined;
	});
	const success = $derived(
		attempt &&
			latest?.id === attempt &&
			latest.text.trim() &&
			(latest.note?.status === 'copied' ||
				latest.note?.status === 'pasted' ||
				latest.note?.status === 'transcribed') &&
			dictation.microphone().kind === 'idle' &&
			!missing,
	);
	const retry = $derived(
		learning &&
			attempt &&
			latest?.id === attempt &&
			latestShown?.tone !== 'busy' &&
			dictation.microphone().kind === 'idle',
	);
	const practice = $derived(learning && !audioOnly && !denied);

	let downloadError = $state<{ id: string; message: string }>();

	async function download(id: string) {
		downloadError = undefined;
		const { error } = await modelDownloads.start(id);
		if (error) downloadError = { id, message: error.message };
	}
</script>

<svelte:head><title>Whispering</title></svelte:head>

<Page
	title={success
		? 'Your first sentence'
		: missing
			? 'Set up dictation'
			: practice
				? 'Try dictation'
				: 'Home'}
	description={success
		? latest?.note?.status === 'pasted'
			? 'Pasted at your cursor.'
			: latest?.note?.status === 'copied'
				? 'Copied to your clipboard. Paste it in any app.'
				: 'Your words are saved in History.'
		: missing
			? 'Choose how to turn your speech into text.'
			: denied
				? 'Allow microphone access to record a sentence.'
				: audioOnly
					? 'Choose how Whispering should transcribe your recordings.'
					: practice && retry
						? 'No words came through. Check the microphone below and try again.'
						: practice
							? 'Read the example aloud or say something of your own.'
							: 'Start a recording here or copy a recent transcript.'}
>
	{#if missing}
		<FirstRun
			name={missing.name}
			description={missing.description}
			sizeBytes={missing.sizeBytes}
			share={modelDownloads.share(missing.id)}
			error={downloadError?.id === missing.id
				? downloadError.message
				: undefined}
			ondownload={() => download(missing.id)}
		/>
		<NeedsLine skipModel />
	{:else if !success}
		<div class="flex flex-col gap-3">
			<RecorderPanel {denied} {audioOnly} {practice} />
			<NeedsLine />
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
							{settings.data['output.paste']
								? 'Pastes at the cursor'
								: 'Copies to the clipboard'}
						</a>
					{/if}
				{/if}
			</div>
		</div>
	{/if}

	{#if success && latest}
		<section
			class="card flex flex-col items-center gap-5 px-6 py-8 text-center"
			aria-label="Your transcript"
		>
			<p
				class="max-w-xl text-2xl leading-relaxed font-medium wrap-anywhere whitespace-pre-wrap"
				role="status"
			>
				{latest.text}
			</p>
			{#if latestShown && latestShown.tone !== 'good'}<ResultAlert
					shown={latestShown}
				/>{/if}
			<div class="flex flex-wrap justify-center gap-2">
				<Button variant="outline" command={copies.text(latest)}
					><CopyIcon /> Copy</Button
				>
				{#if original}<Button variant="ghost" command={original}
						>Copy original</Button
					>{/if}
			</div>
		</section>
		<div class="flex flex-col items-center gap-4 text-center">
			{#if dictation.shortcut()}
				<h2 class="text-lg font-semibold">Try it in another app</h2>
				<kbd data-slot="kbd-group" class="inline-flex items-center gap-1">
					{#each dictation.shortcutKeys() as key}<Shortcut label={key} />{/each}
				</kbd>
				<p class="text-muted-foreground max-w-md text-sm">
					Place your cursor where you want to write. Press once to start and
					again to stop.
					{#if pasteBlocked || !settings.data?.['output.paste']}Paste the copied
						text when you finish.{/if}
				</p>
			{/if}
			<Button onclick={() => (attempt = undefined)}>Continue to Home</Button>
		</div>
	{:else if latest}
		<section class="card flex flex-col gap-2 py-3" aria-labelledby="latest">
			<div class="flex flex-wrap items-center gap-x-2 px-4">
				<h2
					id="latest"
					class="text-muted-foreground flex-1 text-xs font-medium tracking-wide uppercase"
				>
					Latest
				</h2>
				<Button variant="link" href="/recordings">View history</Button>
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

	{#if !success && stats.words > 0}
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
