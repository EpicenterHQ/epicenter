<script lang="ts">
	import { buttonStyles, cn, Input } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { originOf } from '#lib/transcription-server.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const settings = createQuery(() => query(app.settings.read));
	const savedModel = $derived(settings.data?.['cleanup.model'] ?? '');
	let model = $state(settings.data?.['cleanup.model'] ?? '');
	let baseUrl = $state(settings.data?.['cleanup.baseUrl'] ?? '');
	let key = $state('');
	let triedToSave = $state(false);
	const cleanupOrigin = $derived(
		baseUrl.trim() ? originOf(baseUrl) : undefined,
	);
	const otherOrigin = $derived(
		cleanupOrigin &&
			cleanupOrigin !==
				originOf(settings.data?.['transcription.server.baseUrl'] ?? '')
			? cleanupOrigin
			: undefined,
	);
	const urlError = $derived(
		triedToSave && baseUrl.trim() && !cleanupOrigin
			? 'Enter an https:// address (or http://localhost), or leave it blank.'
			: undefined,
	);
	const modelError = $derived(
		triedToSave && !model.trim()
			? 'Enter the chat model that cleans up.'
			: undefined,
	);

	async function saveModel(event: SubmitEvent) {
		event.preventDefault();
		triedToSave = true;
		if (urlError || modelError) return;
		if (otherOrigin && key.trim()) {
			const { error: keyError } = await runMutation(
				queryClient,
				mutation(app.keys.set),
				{
					baseUrl: baseUrl.trim(),
					key: key.trim(),
				},
			);
			if (keyError !== null)
				return toastOnError(keyError, 'Could not save the API key');
			key = '';
		}
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				'cleanup.provider': 'server',
				'cleanup.model': model.trim(),
				'cleanup.baseUrl': baseUrl.trim(),
			},
		);
		if (saveError !== null)
			return toastOnError(saveError, 'Could not save cleanup');
		toast.success('Cleanup server saved');
	}
</script>

<form class="flex flex-col gap-3" onsubmit={saveModel} novalidate>
	<SettingsSection
		title="Cleanup server"
		level={3}
		description="Use a server that supports the OpenAI chat API."
	>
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
			<SettingsRow
				label="API key"
				description="Kept in the macOS Keychain for this server."
				for="cleanup-key"
			>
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
	<button
		type="submit"
		data-slot="button"
		class={cn(buttonStyles({ variant: 'outline' }), 'self-start')}
	>
		{savedModel ? 'Save model' : 'Save cleanup server'}
	</button>
</form>
