<!--
	The models that transcribe on this computer. Downloading a model
	leaves the current choice alone, even if it changes during the download.
	The files live in the Hugging Face cache other apps share, which the
	line under the heading says, since Remove takes a model from them too.
-->
<script lang="ts">
	import { Badge, Button, Progress } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { DEFAULT_SETTINGS } from '#lib/bindings.gen.ts';
	import { saveSettings, toastOnError } from '#lib/feedback.ts';
	import * as modelDownloads from '#lib/model-downloads.ts';
	import { modelSize, reveal } from '#lib/models.tauri.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsSection from './SettingsSection.svelte';

	const models = createQuery(() => query(app.models.list));
	const settings = createQuery(() => query(app.settings.read));
	const inUse = $derived(settings.data?.['transcription.local.model']);

	/** The recommended model first, then the rest as the catalog orders them. */
	const listed = $derived(
		[...(models.data ?? [])].sort(
			(a, b) =>
				Number(b.id === DEFAULT_SETTINGS['transcription.local.model']) -
				Number(a.id === DEFAULT_SETTINGS['transcription.local.model']),
		),
	);

	async function download(id: string) {
		const { error: downloadError } = await modelDownloads.start(id);
		toastOnError(downloadError, 'Could not download the model');
	}

	async function remove(id: string) {
		const { error: removeError } = await runMutation(
			queryClient,
			mutation(app.models.remove),
			id,
		);
		toastOnError(removeError, 'Could not remove the model');
	}
</script>

<SettingsSection
	title="Model"
	level={3}
	description="Downloaded models are kept in the Hugging Face cache on this computer (usually ~/.cache/huggingface/hub), which other apps share. Removing one removes it for them too."
>
	{#if models.error}
		<p class="text-destructive px-4 py-3.5 text-sm" role="alert">
			{models.error}
		</p>
	{/if}
	{#each listed as model (model.id)}
		{@const share = modelDownloads.share(model.id)}
		<div
			class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3.5"
		>
			<div class="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
				<p class="flex items-center gap-2 text-sm font-medium">
					{model.name}
					{#if model.downloaded && model.id === inUse}
						<Badge tone="second">In use</Badge>
					{:else if model.downloaded}
						<Badge>Downloaded</Badge>
					{:else if model.id === DEFAULT_SETTINGS['transcription.local.model']}
						<Badge>Recommended for English</Badge>
					{/if}
				</p>
				<p class="text-muted-foreground text-sm">
					{model.description}{model.streaming ? ' · Live transcription' : ''} · {modelSize(
						model,
					)}
				</p>
				{#if share !== undefined}
					<Progress
						max={1}
						value={share}
						class="mt-2"
						aria-label="Downloading {model.name}"
					/>
				{/if}
			</div>
			<div class="flex shrink-0 items-center gap-1">
				{#if share !== undefined}
					<span class="text-muted-foreground text-sm tabular-nums"
						>{Math.round(share * 100)}%</span
					>
				{:else if !model.downloaded}
					<Button
						variant="outline"
						command={{
							label: `Download · ${modelSize(model)}`,
							run: () => download(model.id),
						}}
					/>
				{:else}
					{#if model.id !== inUse}
						<Button
							variant="outline"
							command={{
								label: 'Use',
								run: async () => {
									await saveSettings(
										{ 'transcription.local.model': model.id },
										'Could not choose the model',
									);
								},
							}}
						/>
					{/if}
					<Button
						variant="ghost"
						command={{
							label: 'Show in Finder',
							run: async () => {
								const { error } = await reveal(model.id);
								toastOnError(error, 'Could not show the model');
							},
						}}
					/>
					<Button
						variant="ghost"
						command={{ label: 'Remove', run: () => remove(model.id) }}
					/>
				{/if}
			</div>
		</div>
	{/each}
</SettingsSection>
