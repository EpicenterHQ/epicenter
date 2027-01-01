<script lang="ts">
	import { Button, Input } from '@epicenter/ui';
	import { createMutation, createQuery } from '@tanstack/svelte-query';
	import { messageOf } from 'wellcrafted/error';
	import { mutation, query } from 'wellcrafted/query';

	import { app } from '#lib/queries.ts';

	import SettingsSection from './SettingsSection.svelte';
	import SharedPreferences from './SharedPreferences.svelte';

	const snapshot = createQuery(() => query(app.homePreferences.snapshot));
	let address = $state('');
	const current = $derived(snapshot.data);
	const connection = createMutation(() => mutation(app.homePreferences.update));

	function connect(target: string | null) {
		if (connection.isPending) return;
		connection.mutate(
			{ address: target, save: null },
			{ onSuccess: () => (address = '') },
		);
	}
</script>

<SettingsSection
	title="Your Epicenter"
	description="Connect to your trusted Epicenter address."
>
	<div class="flex flex-col gap-3 px-4 py-3.5">
		{#if current}
			<div class="flex flex-wrap items-center gap-2">
				<span class="mr-auto text-sm break-all">{current.home}</span>
				<Button
					variant="outline"
					command={{
						label: 'Disconnect',
						disabled: connection.isPending,
						run: () => connect(null),
					}}
				/>
			</div>
		{:else if snapshot.error}
			<p>{messageOf(snapshot.error)}</p>
		{:else if snapshot.isSuccess}
			<label
				>Epicenter address<Input
					type="url"
					placeholder="https://home.example.com"
					bind:value={address}
				/></label
			>
			<Button
				variant="outline"
				command={{
					label: 'Connect',
					disabled: connection.isPending || !address.trim(),
					run: () => connect(address.trim()),
				}}
			/>
		{/if}
		<span role="status" class="text-sm">
			{#if connection.isPending}
				Updating…
			{:else if connection.isError}
				{messageOf(connection.error)}
			{/if}
		</span>
	</div>
</SettingsSection>

{#if current}
	{#key current.home}
		<SharedPreferences personal={current} />
	{/key}
{/if}
