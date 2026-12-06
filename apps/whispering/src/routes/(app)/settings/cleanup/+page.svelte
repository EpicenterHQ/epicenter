<!--
	Cleanup's setup: the chat model that cleans up, and where it is.

	Its server is the transcription server unless another address is given,
	so one provider needs one key. Everything else about cleanup is on Home
	(`CleanupCard.svelte`): turning it on and off, what the model is told,
	and the dictionary.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { runMutation } from 'wellcrafted/query';
	import { keysMutations, queryClient, settingsMutations, settingsQueries } from '#lib/queries.ts';
	import { originOf } from '#lib/transcription-server.ts';
	import SettingsRow from '../SettingsRow.svelte';
	import SettingsSection from '../SettingsSection.svelte';

	const settings = createQuery(() => settingsQueries.read());

	/** Whether a cleanup model is saved; saving the first one turns cleanup on. */
	const saved = $derived(!!settings.data?.['cleanup.model']);

	let model = $state(settings.data?.['cleanup.model'] ?? '');
	let baseUrl = $state(settings.data?.['cleanup.baseUrl'] ?? '');
	let key = $state('');
	let triedToSave = $state(false);

	const cleanupOrigin = $derived(baseUrl.trim() ? originOf(baseUrl) : undefined);
	/**
	 * The cleanup server's origin when it is not the transcription server's,
	 * whose key the main form keeps: only then does this form ask for a key.
	 */
	const otherOrigin = $derived(
		cleanupOrigin && cleanupOrigin !== originOf(settings.data?.['transcription.server.baseUrl'] ?? '')
			? cleanupOrigin
			: undefined,
	);
	const urlError = $derived(
		triedToSave && baseUrl.trim() && !cleanupOrigin
			? 'Enter an address that starts with http:// or https://, or leave it blank.'
			: undefined,
	);
	const modelError = $derived(
		triedToSave && !model.trim() ? 'Enter the chat model that cleans up.' : undefined,
	);

	async function saveModel(event: SubmitEvent) {
		event.preventDefault();
		triedToSave = true;
		if (urlError || modelError) return;
		if (otherOrigin && key.trim()) {
			const keptKey = await runMutation(queryClient, keysMutations.set, {
				baseUrl: baseUrl.trim(),
				key: key.trim(),
			});
			if (keptKey.error) return toastOnError(keptKey, 'Could not save the API key');
			key = '';
		}
		// Saving a model for the first time turns cleanup on; after that it stays on or off as it was.
		const first = !saved;
		const written = await runMutation(queryClient, settingsMutations.update, {
			'cleanup.model': model.trim(),
			'cleanup.baseUrl': baseUrl.trim(),
			...(first ? { 'cleanup.enabled': true } : {}),
		});
		if (written.error) return toastOnError(written, 'Could not save cleanup');
		toast.success(first ? 'Cleanup is on' : 'Cleanup saved');
	}
</script>

<svelte:head><title>Clean up · Whispering</title></svelte:head>

<form class="flex flex-col gap-3" onsubmit={saveModel} novalidate>
	<SettingsSection
		title="Cleanup model"
	>
		{#snippet description()}
			A chat model cleans up each take. It is skipped for fewer than four words and when it takes
			too long; you can always copy the original. Turn it on or off, and change what it is told
			and your dictionary, on <a class="underline underline-offset-2 hover:text-foreground" href="/">Home</a>.
		{/snippet}
		<SettingsRow label="Model" for="cleanup-model" error={modelError}>
			<Input
				id="cleanup-model"
				class="w-64 max-w-full"
				placeholder="llama-3.3-70b-versatile"
				autocomplete="off"
				spellcheck="false"
				aria-invalid={modelError ? true : undefined}
				bind:value={model}
			/>
		</SettingsRow>
		<SettingsRow
			label="Server URL"
			description="Leave blank to use the transcription server and its key."
			for="cleanup-url"
			error={urlError}
		>
			<Input
				id="cleanup-url"
				type="url"
				class="w-64 max-w-full"
				placeholder="The transcription server"
				autocomplete="off"
				spellcheck="false"
				aria-invalid={urlError ? true : undefined}
				bind:value={baseUrl}
			/>
		</SettingsRow>
		{#if otherOrigin}
			<SettingsRow label="API key" description="Kept in the macOS Keychain for this server." for="cleanup-key">
				<Input
					id="cleanup-key"
					type="password"
					class="w-64 max-w-full"
					autocomplete="off"
					placeholder="Blank keeps the saved key"
					bind:value={key}
				/>
			</SettingsRow>
		{/if}
	</SettingsSection>
	<Button type="submit" variant="outline" size="sm" class="self-start">
		{saved ? 'Save model' : 'Turn on cleanup'}
	</Button>
</form>
