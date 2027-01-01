<script lang="ts">
	import { Checkbox, Field, RadioGroup } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { query } from 'wellcrafted/query';

	import { DEFAULT_CLEANUP_PROMPT } from '#lib/bindings.gen.ts';
	import {
		chooseStyle,
		hasLine,
		setLine,
		STYLES,
		SWITCHES,
	} from '#lib/cleanup-instruction.ts';
	import { app } from '#lib/queries.ts';

	import TextFileEditor from './TextFileEditor.svelte';

	const settings = createQuery(() => query(app.settings.read));
	const epicenter = createQuery(() => query(app.epicenter.status));
	const cloudSnapshot = createQuery(() => query(app.cloudPrefs.snapshot));
	const localPrompt = createQuery(() =>
		query(app.textFiles.read, 'cleanup.md'),
	);

	const preferencesSource = $derived(settings.data?.['preferences.source']);
	const metadata = $derived(epicenter.data?.metadata);
	const dataActive = $derived(metadata?.data?.state === 'active');
	const home = createQuery(() => ({
		...query(app.homePreferences.snapshot),
		enabled: preferencesSource === 'home',
	}));
	const sharedPrompt = $derived.by(() => {
		if (preferencesSource === 'home') return home.data?.cleanupPrompt ?? null;
		if (
			preferencesSource !== 'epicenter' ||
			!dataActive ||
			cloudSnapshot.data?.accountId !== metadata?.accountId
		)
			return null;
		const prompt = cloudSnapshot.data?.cleanupPrompt;
		return prompt?.trim() ? prompt : null;
	});
	const hasLocalPrompt = $derived(
		localPrompt.data !== null && localPrompt.data !== undefined,
	);
</script>

<TextFileEditor
	path="cleanup.md"
	legend="Cleanup instructions"
	resetLabel={sharedPrompt !== null ? 'Use shared prompt' : 'Reset to built-in'}
	fallback={sharedPrompt ?? DEFAULT_CLEANUP_PROMPT}
	rows={10}
>
	{#if sharedPrompt !== null && hasLocalPrompt}
		This device uses its own instructions. Reset to use the shared prompt.
	{:else if sharedPrompt !== null}
		Using instructions from {preferencesSource === 'home'
			? 'Your Epicenter'
			: 'Epicenter Cloud'}. Edits here apply only on this device.
	{:else}
		Edits apply only on this device. Cleanup skips transcripts shorter than four
		words.
	{/if}
	{#snippet controls(text, replace)}
		<fieldset>
			<legend class="sr-only">What cleanup does</legend>
			{#each SWITCHES as item, i (item.sentence)}
				<Field.Field orientation="horizontal">
					<Field.Label for="cleanup-{i}">{item.label}</Field.Label>
					<Checkbox
						id="cleanup-{i}"
						checked={hasLine(text, item.sentence)}
						onCheckedChange={(checked) =>
							replace(setLine(text, item.sentence, checked))}
					/>
				</Field.Field>
			{/each}
		</fieldset>
		<div class="flex flex-wrap items-center gap-x-4">
			<span id="cleanup-style" class="font-medium">Style</span>
			<RadioGroup.Root
				class="flex flex-wrap"
				aria-labelledby="cleanup-style"
				name="cleanup-style"
				value={STYLES.find((style) => hasLine(text, style.sentence))
					?.sentence ?? ''}
				onValueChange={(sentence) => replace(chooseStyle(text, sentence))}
			>
				{#each STYLES as style (style.sentence)}
					<label><RadioGroup.Item value={style.sentence} /> {style.label}</label
					>
				{/each}
			</RadioGroup.Root>
		</div>
	{/snippet}
</TextFileEditor>
