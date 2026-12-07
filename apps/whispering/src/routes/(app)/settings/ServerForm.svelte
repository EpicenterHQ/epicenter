<!--
	The transcription server: one form, one Save, which also makes the
	server what transcribes. A preset only fills the fields. There is no
	Test button: the next recording is the test.

	The API key stays in the Keychain and is never read back by the page. When
	one is kept for the address's server, the field says so instead.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { toastOnError } from '#lib/components/ui/toast-on-error/index.ts';
	import { toast } from 'svelte-sonner';
	import { originOf, PRESETS } from '#lib/transcription-server.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { runMutation } from 'wellcrafted/query';
	import {
		keysMutations,
		keysQueries,
		queryClient,
		settingsMutations,
		settingsQueries,
	} from '#lib/queries.ts';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	// The layout read the settings before this page opened, so the form starts
	// from what is saved. What is typed stays while Settings is open and
	// this form is the choice; leaving either drops it unsaved.
	const settings = createQuery(() => settingsQueries.read());
	let baseUrl = $state(settings.data?.['transcription.server.baseUrl'] ?? '');
	let model = $state(settings.data?.['transcription.server.model'] ?? '');
	let key = $state('');
	let saving = $state(false);
	/** Errors show once Save was pressed, and each clears as its field is fixed. */
	let triedToSave = $state(false);

	const origin = $derived(originOf(baseUrl));
	const urlError = $derived(
		triedToSave && !origin ? 'Enter an address that starts with http:// or https://.' : undefined,
	);
	const modelError = $derived(
		triedToSave && !model.trim() ? 'Enter the model the server should use.' : undefined,
	);

	/** Whether a key is kept for `origin`'s server; asked again when the origin changes. */
	const keySaved = createQuery(() => ({ ...keysQueries.has(origin ?? ''), enabled: !!origin }));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		triedToSave = true;
		if (urlError || modelError) return;
		const server = { baseUrl: baseUrl.trim(), model: model.trim() };
		saving = true;
		if (key.trim()) {
			const kept = await runMutation(queryClient, keysMutations.set, {
				baseUrl: server.baseUrl,
				key: key.trim(),
			});
			if (kept.error) {
				saving = false;
				return toastOnError(kept, 'Could not save the API key');
			}
		}
		const saved = await runMutation(queryClient, settingsMutations.update, {
			'transcription.provider': 'server',
			'transcription.server.baseUrl': server.baseUrl,
			'transcription.server.model': server.model,
		});
		saving = false;
		if (saved.error) return toastOnError(saved, 'Could not save the settings');
		key = '';
		toast.success('Saved');
	}

	async function forgetKey() {
		if (!origin) return;
		const forgotten = await runMutation(queryClient, keysMutations.set, { baseUrl: origin, key: '' });
		toastOnError(forgotten, 'Could not remove the API key');
	}
</script>

<form class="flex flex-col gap-3" onsubmit={save} novalidate>
	<SettingsSection
		title="Server"
		level={3}
		description="Any server with an OpenAI-compatible transcription endpoint. Each recording is sent to it when you stop."
	>
		<SettingsRow label="Fill in for">
			{#each PRESETS as preset (preset.label)}
				<Button
					variant="outline"
					size="sm"
					onclick={() => {
						baseUrl = preset.baseUrl;
						model = preset.model ?? model;
					}}
				>
					{preset.label}
				</Button>
			{/each}
		</SettingsRow>
		<SettingsRow label="Server URL" for="base-url" error={urlError}>
			<Input
				id="base-url"
				type="url"
				class="w-72 max-w-full"
				placeholder="https://api.openai.com/v1"
				autocomplete="off"
				spellcheck="false"
				aria-invalid={urlError ? true : undefined}
				bind:value={baseUrl}
			/>
		</SettingsRow>
		<SettingsRow label="Model" for="model" error={modelError}>
			<Input
				id="model"
				class="w-72 max-w-full"
				placeholder="whisper-1"
				autocomplete="off"
				spellcheck="false"
				aria-invalid={modelError ? true : undefined}
				bind:value={model}
			/>
		</SettingsRow>
		<SettingsRow label="API key" for="api-key">
			{#snippet description()}
				Kept in the macOS Keychain for this server.
				{#if keySaved.data}
					<Button variant="link" size="sm" class="h-auto p-0" onclick={forgetKey}>Remove the saved key</Button>
				{/if}
			{/snippet}
			<Input
				id="api-key"
				type="password"
				class="w-72 max-w-full"
				autocomplete="off"
				placeholder={keySaved.data ? 'Saved; type to replace' : 'Blank for a local server'}
				bind:value={key}
			/>
		</SettingsRow>
	</SettingsSection>
	<Button type="submit" size="sm" class="self-start" disabled={saving}>Save</Button>
</form>
