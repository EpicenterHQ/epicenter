<script lang="ts">
	import { Button } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { toast } from 'svelte-sonner';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { Capability } from '#lib/bindings.gen.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import Connect from './Connect.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const epicenter = createQuery(() => query(app.epicenter.status));
	const settings = createQuery(() => query(app.settings.read));
	const flow = $derived(epicenter.data?.flow);
	const metadata = $derived(epicenter.data?.metadata ?? null);
	const intelligence = $derived(metadata?.intelligence ?? null);
	const dataGrant = $derived(metadata?.data ?? null);
	const permissions = $derived([
		{
			capability: 'intelligence',
			label: 'Intelligence',
			grant: intelligence,
			description:
				intelligence?.state === 'active'
					? `Cleanup · ${intelligence.dailyLimit} attempts/day`
					: 'Use Epicenter to clean up transcripts.',
		},
		{
			capability: 'data',
			label: 'Shared preferences',
			grant: dataGrant,
			description:
				dataGrant?.state === 'active'
					? settings.data?.['preferences.source'] === 'epicenter'
						? 'Epicenter Cloud selected in Dictionary.'
						: 'Not in use. Choose Epicenter Cloud in Dictionary.'
					: 'Share your dictionary and cleanup prompt across devices.',
		},
	] as const);

	const firstConnection = $derived(
		intelligence?.state !== 'active' && dataGrant?.state !== 'active',
	);
	let busy = $state(false);

	async function cancelEpicenter() {
		const { error } = await runMutation(
			queryClient,
			mutation(app.epicenter.cancel),
			undefined,
		);
		toastOnError(error, 'Could not cancel sign-in');
	}

	async function disconnectEpicenter(capability: Capability | null) {
		busy = true;
		try {
			const { data, error } = await runMutation(
				queryClient,
				mutation(app.epicenter.disconnect),
				capability,
			);
			if (error !== null)
				return toastOnError(error, 'Could not disconnect Epicenter');
			const label =
				capability === 'intelligence'
					? 'Epicenter Intelligence'
					: capability === 'data'
						? 'Epicenter shared preferences'
						: 'Epicenter';
			toast.success(
				data.serverRevoked
					? `Disconnected ${label}`
					: `Disconnected ${label} on this device (revoke online when connected)`,
			);
		} finally {
			busy = false;
		}
	}
</script>

<SettingsSection
	description={metadata
		? `Connected as ${metadata.label} (${metadata.accountId.slice(0, 8)}). Manage each permission separately.`
		: 'Optional. Credentials stay in the OS Keychain.'}
>
	{#if flow?.state === 'pending'}
		<div class="flex flex-col gap-2 px-4 py-3">
			<p class="text-muted-foreground text-sm">
				Approve <strong
					>{permissions.find((p) => p.capability === flow.capability)?.label ??
						'Epicenter access'}</strong
				>
				at
				<span class="text-foreground font-mono break-all"
					>{flow.verificationUri}</span
				> with this code.
			</p>
			<p class="font-mono text-2xl font-semibold tracking-widest select-all">
				{flow.userCode}
			</p>
			<div>
				<Button
					variant="outline"
					command={{ label: 'Cancel', run: cancelEpicenter }}
				/>
			</div>
		</div>
	{:else if firstConnection}
		<SettingsRow
			label="Epicenter"
			description={flow?.state === 'failed'
				? flow.message
				: 'Choose Intelligence, shared preferences, or both with one code.'}
		>
			<Connect capability={null} disabled={busy} />
		</SettingsRow>
	{/if}
	{#each permissions as { capability, label, grant, description } (capability)}
		{@const pending = busy || flow?.state === 'pending'}
		<SettingsRow
			{label}
			description={!firstConnection &&
			flow?.state === 'failed' &&
			flow.capability === capability
				? flow.message
				: grant?.state === 'offerChanged'
					? 'The offer changed. Reconnect to review it.'
					: grant?.state === 'revoked'
						? 'Permission revoked. Reconnect to use it again.'
						: grant
							? `Connected · ${description}`
							: description}
		>
			<div class="flex gap-2">
				{#if !firstConnection && grant?.state !== 'active'}
					<Connect {capability} disabled={pending} />
				{/if}
				{#if grant}
					<Button
						variant="outline"
						command={{
							label: grant.state === 'active' ? 'Disconnect' : 'Remove',
							disabled: pending,
							run: () => disconnectEpicenter(capability),
						}}
					/>
				{/if}
			</div>
		</SettingsRow>
	{/each}

	{#if intelligence?.state === 'active'}
		<details class="px-4 py-3 text-sm">
			<summary class="cursor-pointer">Cleanup model</summary>
			<p class="text-muted-foreground mt-2 wrap-anywhere">
				{intelligence.provider} · {intelligence.model}
			</p>
		</details>
	{/if}
	{#if intelligence && dataGrant}
		<SettingsRow
			label="Account"
			description="Disconnect both Intelligence and Shared preferences from this device."
		>
			<Button
				variant="outline"
				command={{
					label: 'Disconnect all',
					disabled: busy || flow?.state === 'pending',
					run: () => disconnectEpicenter(null),
				}}
			/>
		</SettingsRow>
	{/if}
</SettingsSection>
