<script lang="ts">
	import { Badge, Button, Card, Field, Section, Switch } from '@epicenter/ui';

	let accounts = $state([
		{ name: 'Personal', email: 'sam@example.com', alerts: true, digest: true },
		{
			name: 'Work',
			email: 'sam@studio.example.com',
			alerts: false,
			digest: true,
		},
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
			command={{
				label: muted ? 'Unmute all' : 'Mute all',
				run: () => {
					const enable = muted;
					for (const account of accounts) account.alerts = enable;
				},
			}}
		/>
	{/snippet}

	<div class="grid gap-4 lg:grid-cols-2">
		{#each accounts as account, i (account.email)}
			<Card.Root>
				<Card.Header>
					<Card.Title><h4>{account.name}</h4></Card.Title>
					<Card.Description>{account.email}</Card.Description>
					<Card.Action>
						<Badge variant="secondary"
							>{account.alerts ? 'Alerts on' : 'Muted'}</Badge
						>
					</Card.Action>
				</Card.Header>
				<Card.Content>
					<Field.Group class="gap-4">
						<Field.Field orientation="horizontal">
							<Field.Label for="alerts-{i}">New message alerts</Field.Label>
							<Switch id="alerts-{i}" bind:checked={account.alerts} />
						</Field.Field>
						<Field.Field orientation="horizontal">
							<Field.Label for="digest-{i}">Weekly digest</Field.Label>
							<Switch id="digest-{i}" bind:checked={account.digest} />
						</Field.Field>
					</Field.Group>
				</Card.Content>
				<Card.Footer>
					<label
						class="flex min-h-10 cursor-pointer items-center gap-2 text-sm"
					>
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
				</Card.Footer>
			</Card.Root>
		{/each}
	</div>
</Section>
