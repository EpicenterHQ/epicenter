<script lang="ts">
	import { Badge, Button, Card, Field, Section, Switch } from '@epicenter/ui';

	let accounts = $state([
		{ name: 'Personal', email: 'sam@example.com', alerts: true, digest: true },
		{ name: 'Work', email: 'sam@studio.example.com', alerts: false, digest: true },
	]);
	let primary = $state(accounts[0]!.email);
	const muted = $derived(accounts.every((account) => !account.alerts));
</script>

<Section
	title="Connected accounts"
	description="Choose where to receive updates and which address to send from."
	level={3}
>
	{#snippet action()}
		<Button
			variant="outline"
			onclick={() => {
				const enable = muted;
				for (const account of accounts) account.alerts = enable;
			}}
		>
			{muted ? 'Unmute all' : 'Mute all'}
		</Button>
	{/snippet}

	<div class="grid gap-4 lg:grid-cols-2">
		{#each accounts as account (account.email)}
			<Card title={account.name} description={account.email} level={4}>
				{#snippet action()}
					<Badge variant="secondary">{account.alerts ? 'Alerts on' : 'Muted'}</Badge>
				{/snippet}

				<Field label="New message alerts" layout="inline">
					<Switch bind:checked={account.alerts} />
				</Field>
				<Field label="Weekly digest" layout="inline">
					<Switch bind:checked={account.digest} />
				</Field>

				{#snippet footer()}
					<label class="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
						<input
							type="radio"
							name="sender"
							class="accent-primary size-4"
							value={account.email}
							checked={primary === account.email}
							onchange={() => (primary = account.email)}
						/>
						Default sender<span class="sr-only"> for {account.name}</span>
					</label>
				{/snippet}
			</Card>
		{/each}
	</div>
</Section>
