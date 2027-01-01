<script lang="ts">
	import { SimpleSelect } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { Settings } from '#lib/bindings.gen.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	import CleanupPrompt from './CleanupPrompt.svelte';
	import CleanupServer from './CleanupServer.svelte';
	import Connect from './Connect.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';
	import Transcription from './Transcription.svelte';

	const settings = createQuery(() => query(app.settings.read));
	const status = createQuery(() => query(app.epicenter.status));
	const transcription = $derived(
		settings.data?.['transcription.provider'] ?? 'local',
	);
	const cleanup = $derived(settings.data?.['cleanup.provider'] ?? 'off');
	const source = $derived(settings.data?.['preferences.source'] ?? 'off');
	const intelligence = $derived(
		status.data?.metadata?.intelligence?.state === 'active',
	);
	const data = $derived(status.data?.metadata?.data?.state === 'active');

	const needsCleanup = $derived(cleanup === 'epicenter' && !intelligence);
	const needsSync = $derived(source === 'epicenter' && !data);

	async function choose(change: Partial<Settings>) {
		const { error } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			change,
		);
		toastOnError(error, 'Could not save the setting');
	}
</script>

<SettingsSection>
	<SettingsRow
		label="Transcription"
		for="provider"
		description={transcription === 'local'
			? 'Audio stays on this device.'
			: 'Recordings go to your server.'}
	>
		<SimpleSelect
			id="provider"
			label="Transcription"
			class="w-52 max-w-full"
			options={[
				{ value: 'local', label: 'This device' },
				{ value: 'server', label: 'Custom server' },
			]}
			bind:value={
				() => transcription,
				(value) => {
					if (value === 'local' || value === 'server')
						void choose({ 'transcription.provider': value });
				}
			}
		/>
	</SettingsRow>
	<SettingsRow
		label="Cleanup"
		for="cleanup-provider"
		description={cleanup === 'off'
			? 'Apply dictionary rules only.'
			: cleanup === 'server'
				? 'Send text and instructions to your chat server.'
				: intelligence
					? 'Send text and instructions to Epicenter Intelligence.'
					: 'Connect to clean up text. Until then, you get the original words.'}
	>
		<SimpleSelect
			id="cleanup-provider"
			label="Cleanup"
			class="w-52 max-w-full"
			options={[
				{ value: 'off', label: 'Off' },
				{ value: 'server', label: 'Custom server' },
				{ value: 'epicenter', label: 'Epicenter Intelligence' },
			]}
			bind:value={
				() => cleanup,
				(value) => {
					if (value === 'off' || value === 'server' || value === 'epicenter')
						void choose({ 'cleanup.provider': value });
				}
			}
		/>
	</SettingsRow>
	{#if needsCleanup && !needsSync}
		<div class="px-4 py-3"><Connect capability="intelligence" inline /></div>
	{/if}
	<SettingsRow label="Shared preferences" for="preferences-source">
		{#snippet description()}
			{#if source === 'off'}
				Use only your local dictionary and prompt.
			{:else if source === 'epicenter' && !data}
				Connect to share your dictionary and cleanup prompt.
			{:else}
				<a
					class="underline underline-offset-2"
					href={sectionHref('dictionary')}
				>
					{source === 'home'
						? 'Manage dictionary and prompt on Your Epicenter'
						: 'Edit shared dictionary and prompt'}
				</a>
			{/if}
		{/snippet}
		<SimpleSelect
			id="preferences-source"
			label="Shared preferences"
			class="w-52 max-w-full"
			options={[
				{ value: 'off', label: 'None' },
				{ value: 'epicenter', label: 'Epicenter Cloud' },
				{ value: 'home', label: 'Your Epicenter' },
			]}
			bind:value={
				() => source,
				(value) => {
					if (value === 'off' || value === 'epicenter' || value === 'home')
						void choose({ 'preferences.source': value });
				}
			}
		/>
	</SettingsRow>
	{#if needsSync}
		<div class="px-4 py-3">
			<Connect capability={needsCleanup ? null : 'data'} inline />
		</div>
	{/if}
</SettingsSection>

<Transcription />
{#if cleanup === 'server'}
	<CleanupServer />
{/if}
{#if cleanup !== 'off'}
	<CleanupPrompt />
{/if}
