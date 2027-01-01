<script lang="ts">
	import { buttonStyles, cn, SimpleSelect, Switch } from '@epicenter/ui';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { toastOnError } from '#lib/feedback.ts';
	import { LANGUAGES } from '#lib/languages.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { FONADALABS_URL } from '#lib/transcription-server.ts';

	import LocalModels from './LocalModels.svelte';
	import ServerForm from './ServerForm.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const LANGUAGE_OPTIONS = LANGUAGES.map((known) => ({
		value: known.code,
		label: known.name,
	}));
	const FONADALABS_LANGUAGES = [
		{ value: 'en', label: 'English' },
		{ value: 'hi', label: 'Hindi' },
		{ value: 'ta', label: 'Tamil' },
		{ value: 'te', label: 'Telugu' },
		{ value: 'bn', label: 'Bengali' },
		{ value: 'gu', label: 'Gujarati' },
		{ value: 'kn', label: 'Kannada' },
		{ value: 'ml', label: 'Malayalam' },
		{ value: 'mr', label: 'Marathi' },
		{ value: 'or', label: 'Odia' },
		{ value: 'pa', label: 'Punjabi' },
	];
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
	const isFonadaLabs = $derived(
		provider === 'server' &&
			settings.data?.['transcription.server.baseUrl']?.replace(/\/+$/, '') ===
				FONADALABS_URL,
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

	let managing = $state(false);
</script>

{#if provider === 'local'}
	{#if chosen?.downloaded}
		<SettingsSection>
			<SettingsRow
				label="Speech model"
				description="Downloaded and available offline"
			>
				<button
					type="button"
					data-slot="button"
					class={cn(
						buttonStyles({ variant: 'outline' }),
						'w-52 max-w-full justify-between',
					)}
					aria-expanded={managing}
					onclick={() => (managing = !managing)}
				>
					<span class="truncate">{managing ? 'Hide models' : chosen.name}</span>
					<ChevronDown
						aria-hidden="true"
						class={managing ? 'rotate-180' : ''}
					/>
				</button>
			</SettingsRow>
		</SettingsSection>
	{/if}
	{#if managing || !chosen?.downloaded}
		<LocalModels />
	{/if}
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
			description={isFonadaLabs
				? 'Choose the language spoken in the recording.'
				: 'Choose a language for short recordings, or let the model detect it if you switch languages.'}
			for="language"
		>
			<SimpleSelect
				id="language"
				label="I dictate in"
				options={isFonadaLabs ? FONADALABS_LANGUAGES : LANGUAGE_OPTIONS}
				class="w-44"
				bind:value={
					() =>
						isFonadaLabs &&
						!FONADALABS_LANGUAGES.some((option) => option.value === language)
							? 'en'
							: language,
					(code) => void chooseLanguage(code)
				}
			/>
		</SettingsRow>
	</SettingsSection>
{/if}

{#if provider === 'server'}
	<ServerForm />
{/if}
