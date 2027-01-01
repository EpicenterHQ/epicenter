<!--
	The transcription server: one form, one Save, which also makes the
	server what transcribes. A preset only fills the fields. There is no
	Test button: the next recording is the test.

	The API key stays in the Keychain and is never read back by the page. When
	one is kept for the address's server, the field says so instead.
-->
<script lang="ts">
	import { Button, buttonStyles, cn, Field, Input } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import {
		FONADALABS_URL,
		originOf,
		PRESETS,
	} from '#lib/transcription-server.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	// The layout read the settings before this page opened, so the form starts
	// from what is saved. What is typed stays while Settings is open and
	// this form is the choice; leaving either drops it unsaved.
	const settings = createQuery(() => query(app.settings.read));
	let baseUrl = $state(settings.data?.['transcription.server.baseUrl'] ?? '');
	let model = $state(settings.data?.['transcription.server.model'] ?? '');
	let key = $state('');
	let saving = $state(false);
	/** Errors show once Save was pressed, and each clears as its field is fixed. */
	let triedToSave = $state(false);

	const origin = $derived(originOf(baseUrl));
	const isFonadaLabs = $derived(
		baseUrl.trim().replace(/\/+$/, '') === FONADALABS_URL,
	);
	const urlError = $derived(
		triedToSave && !origin
			? 'Use HTTPS for remote servers. HTTP works only on localhost, 127.0.0.1 or [::1].'
			: undefined,
	);
	const modelError = $derived(
		triedToSave && !isFonadaLabs && !model.trim()
			? 'Enter the model the server should use.'
			: undefined,
	);
	/** Whether a key is kept for `origin`'s server; asked again when the origin changes. */
	const keySaved = createQuery(() => ({
		...query(app.keys.has, origin ?? ''),
		enabled: !!origin,
	}));
	const keyError = $derived(
		triedToSave && isFonadaLabs && !key.trim() && !keySaved.data
			? 'Enter a FonadaLabs API key.'
			: undefined,
	);

	async function save(event: SubmitEvent) {
		event.preventDefault();
		triedToSave = true;
		if (urlError || modelError || keyError) return;
		const server = {
			baseUrl: baseUrl.trim(),
			model: isFonadaLabs ? 'kapture_v3_1' : model.trim(),
		};
		saving = true;
		if (key.trim()) {
			const { error: keyError } = await runMutation(
				queryClient,
				mutation(app.keys.set),
				{
					baseUrl: server.baseUrl,
					key: key.trim(),
				},
			);
			if (keyError !== null) {
				saving = false;
				return toastOnError(keyError, 'Could not save the API key');
			}
		}
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				'transcription.provider': 'server',
				'transcription.server.baseUrl': server.baseUrl,
				'transcription.server.model': server.model,
				...(isFonadaLabs &&
				![
					'en',
					'hi',
					'ta',
					'te',
					'bn',
					'gu',
					'kn',
					'ml',
					'mr',
					'or',
					'pa',
				].includes(settings.data?.['transcription.language'] ?? '')
					? { 'transcription.language': 'en' }
					: {}),
			},
		);
		saving = false;
		if (saveError !== null)
			return toastOnError(saveError, 'Could not save the settings');
		key = '';
		toast.success('Saved');
	}

	async function forgetKey() {
		if (!origin) return;
		const { error: forgetError } = await runMutation(
			queryClient,
			mutation(app.keys.set),
			{ baseUrl: origin, key: '' },
		);
		toastOnError(forgetError, 'Could not remove the API key');
	}
</script>

<form class="flex flex-col gap-3" onsubmit={save} novalidate>
	<SettingsSection
		title="Server"
		level={3}
		description={isFonadaLabs
			? 'FonadaLabs Kapture receives each completed recording through its native API.'
			: 'Any server with an OpenAI-compatible transcription endpoint. Each recording is sent to it when you stop.'}
	>
		<SettingsRow label="Fill in for">
			{#each PRESETS as preset (preset.label)}
				<Button
					variant="outline"
					command={{
						label: preset.label,
						run: () => {
							baseUrl = preset.baseUrl;
							model = preset.model ?? model;
						},
					}}
				/>
			{/each}
		</SettingsRow>
		<Field.Field
			orientation="horizontal"
			class="px-4 py-3.5"
			data-invalid={!!urlError}
		>
			<Field.Label for="server-url">Server URL</Field.Label>
			<Input
				id="server-url"
				aria-invalid={!!urlError}
				aria-describedby={urlError ? 'server-url-error' : undefined}
				type="url"
				class="w-72 max-w-full"
				placeholder="https://api.openai.com/v1"
				autocomplete="off"
				spellcheck="false"
				bind:value={baseUrl}
			/>
			{#if urlError}
				<Field.Error id="server-url-error" class="basis-full"
					>{urlError}</Field.Error
				>
			{/if}
		</Field.Field>
		<Field.Field
			orientation="horizontal"
			class="px-4 py-3.5"
			data-invalid={!!modelError}
		>
			<Field.Label for="server-model">Model</Field.Label>
			<Input
				id="server-model"
				aria-invalid={!!modelError}
				aria-describedby={modelError ? 'server-model-error' : undefined}
				class="w-72 max-w-full"
				placeholder="whisper-1"
				autocomplete="off"
				spellcheck="false"
				disabled={isFonadaLabs}
				bind:value={model}
			/>
			{#if modelError}
				<Field.Error id="server-model-error" class="basis-full"
					>{modelError}</Field.Error
				>
			{/if}
		</Field.Field>
		<SettingsRow label="API key" for="api-key" error={keyError}>
			{#snippet description()}
				Kept in this device's credential store for this server.
				{#if keySaved.data}
					<Button
						variant="link"
						command={{ label: 'Remove the saved key', run: forgetKey }}
					/>
				{/if}
			{/snippet}
			<Input
				id="api-key"
				type="password"
				aria-invalid={!!keyError}
				class="w-72 max-w-full"
				autocomplete="off"
				placeholder={keySaved.data
					? 'Saved; type to replace'
					: 'Blank for a local server'}
				bind:value={key}
			/>
		</SettingsRow>
	</SettingsSection>
	<button
		type="submit"
		data-slot="button"
		class={cn(buttonStyles(), 'self-start')}
		disabled={saving}
	>
		Save
	</button>
</form>
