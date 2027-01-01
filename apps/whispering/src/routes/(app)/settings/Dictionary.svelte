<script lang="ts">
	import { SimpleSelect } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import Connect from './Connect.svelte';
	import HomePreferences from './HomePreferences.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';
	import SharedPreferences from './SharedPreferences.svelte';
	import TextFileEditor from './TextFileEditor.svelte';

	const settings = createQuery(() => query(app.settings.read));
	const epicenter = createQuery(() => query(app.epicenter.status));
	const metadata = $derived(epicenter.data?.metadata);
	const source = $derived(settings.data?.['preferences.source'] ?? 'off');
	const connected = $derived(metadata?.data?.state === 'active');
	const needsCleanup = $derived(
		settings.data?.['cleanup.provider'] === 'epicenter' &&
			metadata?.intelligence?.state !== 'active',
	);
	async function choose(value: string) {
		if (value !== 'off' && value !== 'epicenter' && value !== 'home') return;
		const { error } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			{ 'preferences.source': value },
		);
		if (error) return toastOnError(error, 'Could not save the setting');
		if (value === 'epicenter' && connected) {
			const { error: refreshError } = await runMutation(
				queryClient,
				mutation(app.cloudPrefs.refresh),
				undefined,
			);
			toastOnError(refreshError, 'Could not refresh shared preferences');
		}
	}
</script>

<p class="text-muted-foreground text-sm">
	One entry per line. Add a spelling like <code>Epicenter</code>, correct a
	phrase with
	<code>whisper ring -> Whispering</code>, or remove a word with
	<code>um -></code>.
</p>

<SettingsSection>
	<SettingsRow label="Shared preferences" for="preferences-source">
		{#snippet description()}
			{#if source === 'off'}
				{connected
					? 'Cloud connected, but only local entries are in use.'
					: 'Only this device’s dictionary and cleanup prompt are used.'}
			{:else if source === 'epicenter' && !connected}
				Connect to use your shared dictionary and cleanup prompt.
			{:else}
				Local corrections and cleanup instructions take priority.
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
			bind:value={() => source, choose}
		/>
	</SettingsRow>
	{#if source === 'epicenter' && !connected}
		<div class="px-4 py-3">
			<Connect capability={needsCleanup ? null : 'data'} inline />
		</div>
	{/if}
</SettingsSection>

{#if source === 'home'}
	<HomePreferences />
{:else if connected && metadata}
	{#key JSON.stringify([metadata.accountId, metadata.data?.grantId])}
		<SharedPreferences
			accountId={metadata.accountId}
			inUse={source === 'epicenter'}
		/>
	{/key}
{/if}

<TextFileEditor
	path="dictionary.txt"
	legend="Dictionary on this device"
	rows={6}
	placeholder="Add local spellings or corrections"
>
	Saves automatically on this device. For the same phrase, these rules take
	priority over shared ones.
</TextFileEditor>
