<!--
	Settings' Transcription section. What turns a recording into text: a model on
	this computer, or a server. Both stay set up; the choice here says which
	one transcribes. Only models that accept a language hint show the language picker.
-->
<script lang="ts">
	import { SimpleSelect, Switch } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { toastOnError } from '#lib/feedback.ts';
	import { LANGUAGES } from '#lib/languages.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import LocalModels from './LocalModels.svelte';
	import ServerForm from './ServerForm.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const PROVIDERS = [
		{ value: 'local', label: 'This computer' },
		{ value: 'server', label: 'A server' },
	] as const;
	const LANGUAGE_OPTIONS = LANGUAGES.map((known) => ({
		value: known.code,
		label: known.name,
	}));
	const settings = createQuery(() => query(app.settings.read));
	const models = createQuery(() => query(app.models.list));
	const chosen = $derived(
		models.data?.find(
			(model) => model.id === settings.data?.['transcription.local.model'],
		),
	);
	const provider = $derived(
		settings.data?.['transcription.provider'] ?? 'local',
	);

	const language = $derived(settings.data?.['transcription.language'] ?? '');

	async function preview(enabled: boolean) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				'transcription.livePreview': enabled,
			},
		);
		toastOnError(saveError, 'Could not save the live preview setting');
	}

	async function chooseLanguage(code: string) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				'transcription.language': code,
			},
		);
		toastOnError(saveError, 'Could not save the language');
	}

	async function choose(value: string) {
		if (value !== 'local' && value !== 'server') return;
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{
				'transcription.provider': value,
			},
		);
		toastOnError(saveError, 'Could not save the choice');
	}
</script>

<SettingsSection description="What turns a recording into text.">
	<SettingsRow
		label="Transcribe with"
		description={provider === 'local'
			? 'Private, and works offline. A model is downloaded once.'
			: 'OpenAI, Groq, or a server of your own. Each recording is sent to it.'}
		for="provider"
	>
		<SimpleSelect
			id="provider"
			label="Transcribe with"
			options={PROVIDERS}
			class="w-44"
			bind:value={() => provider, (value) => void choose(value)}
		/>
	</SettingsRow>
</SettingsSection>

{#if provider === 'local'}
	<LocalModels />
	{#if chosen?.streaming}
		<SettingsSection>
			<SettingsRow
				label="Live transcription"
				description="Show words above the recording controls as you speak. Whispering transcribes the full recording when you stop."
				for="live-preview"
			>
				<Switch
					id="live-preview"
					checked={settings.data?.['transcription.livePreview'] === true}
					onCheckedChange={preview}
				/>
			</SettingsRow>
		</SettingsSection>
	{/if}
{/if}

{#if provider === 'server' || chosen?.supportsLanguage}
	<SettingsSection title="Language" level={3}>
		<SettingsRow
			label="I dictate in"
			description="Choose a language for short recordings, or let the model detect it if you switch languages."
			for="language"
		>
			<SimpleSelect
				id="language"
				label="I dictate in"
				options={LANGUAGE_OPTIONS}
				class="w-44"
				bind:value={() => language, (code) => void chooseLanguage(code)}
			/>
		</SettingsRow>
	</SettingsSection>
{/if}

{#if provider === 'server'}
	<ServerForm />
{/if}
