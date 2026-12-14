<script lang="ts">
	import { Button, Input } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { runMutation } from 'wellcrafted/query';
	import { dictationsMutations, dictationsQueries, queryClient } from '#lib/queries.ts';
	import SettingsSection from './SettingsSection.svelte';

	const home = createQuery(() => dictationsQueries.destination());
	let link = $state('');
	let changing = $state(false);
	let pending = $state(false);
	let problem = $state('');

	async function connect(destination: string | null) {
		if (pending) return;
		pending = true;
		problem = '';
		try {
			const result = await runMutation(queryClient, dictationsMutations.connect, destination);
			if (result.error) {
				problem = result.error.message;
				return;
			}
			changing = false;
			link = '';
		} finally {
			pending = false;
		}
	}
</script>

<SettingsSection description="Saved text stays on this device. Connect your Epicenter to send individual copies from History.">
	<div class="flex flex-col gap-3 px-4 py-3.5 text-sm">
		{#if home.isError}
			<p role="alert" class="text-destructive">{home.error.message}</p>
		{:else if home.isPending}
			<p>Checking settings…</p>
		{:else if home.data && !changing}
			<p class="font-medium wrap-anywhere">{home.data.split('/#')[0]}</p>
			<p class="text-muted-foreground">Disconnecting keeps saved text, pending deliveries and copies already sent.</p>
			<div class="flex flex-wrap gap-(--control-gap)">
				<Button disabled={pending} onclick={() => { changing = true; problem = ''; }}>Change link</Button>
				<Button variant="plain" disabled={pending} onclick={() => connect(null)}>Disconnect</Button>
			</div>
		{:else}
			<form class="flex flex-col gap-2" onsubmit={event => { event.preventDefault(); void connect(link.trim()); }}>
				<label class="flex flex-col gap-1.5">
					<span class="font-medium">Epicenter link</span>
					<Input bind:value={link} placeholder="Paste your private link" autocomplete="off" spellcheck={false} disabled={pending} />
				</label>
				<p class="text-muted-foreground">Use the link from Dictations → Link on your own Epicenter. Connecting verifies the address without sending any saved text.</p>
				<div class="flex gap-(--control-gap)">
					<Button type="submit" variant="primary" {pending} disabled={!link.trim() || pending}>{changing ? 'Verify and update' : 'Connect'}</Button>
					{#if changing}
						<Button type="button" variant="plain" disabled={pending} onclick={() => { changing = false; link = ''; problem = ''; }}>Cancel</Button>
					{/if}
				</div>
			</form>
		{/if}
		{#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
	</div>
</SettingsSection>
