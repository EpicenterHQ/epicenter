<script lang="ts">
	import {
		Badge,
		Button,
		IconButton,
		Input,
		List,
		ListHeader,
		ListLabel,
		Row,
		State,
		ToggleGroup,
	} from '@epicenter/ui';
	import Star from '@lucide/svelte/icons/star';

	const recordings = [
		{
			title: 'Launch notes',
			duration: '2:14',
			text: 'Open with the new recorder. Show how a single shortcut works in any app.',
		},
		{
			title: 'Design critique',
			duration: '6:08',
			text: 'Keep the keys together and explain where the transcript goes.',
		},
		{
			title: 'Wednesday standup',
			duration: '4:32',
			text: 'Check the mobile layout before sending the release notes.',
		},
	];
	let filter = $state('All');
	let query = $state('');
	let starred = $state(['Launch notes']);
	let current = $state.raw(recordings[0]);
	const visible = $derived(
		recordings.filter(
			(r) =>
				(filter === 'All' || starred.includes(r.title)) &&
				r.title.toLowerCase().includes(query.toLowerCase()),
		),
	);
</script>

<div class="grid gap-4">
	<ListHeader>
		<Input
			class="min-w-32 flex-1"
			type="search"
			placeholder="Search recordings"
			aria-label="Search recordings"
			bind:value={query}
		/>
		<ToggleGroup.Root
			type="single"
			aria-label="Filter recordings"
			bind:value={filter}
		>
			<ToggleGroup.Item value="All">All</ToggleGroup.Item>
			<ToggleGroup.Item value="Starred">Starred</ToggleGroup.Item>
		</ToggleGroup.Root>
	</ListHeader>
	<List label="Recordings" variant="table" narrow="wrap">
		<ListLabel count={visible.length}>Today</ListLabel>
		{#each visible as recording (recording.title)}
			{@const favorite = starred.includes(recording.title)}
			<Row
				command={{
					id: recording.title,
					label: recording.title,
					run: () => (current = recording),
				}}
				current={current === recording}
				corner={recording.duration}
			>
				{#snippet end(props)}
					<IconButton
						{...props}
						aria-pressed={favorite}
						command={{
							label: 'Star ' + recording.title,
							run: () =>
								(starred = favorite
									? starred.filter((t) => t !== recording.title)
									: [...starred, recording.title]),
						}}
					>
						<Star fill={favorite ? 'currentColor' : 'none'} />
					</IconButton>
				{/snippet}
			</Row>
		{/each}
	</List>
	{#if !visible.length}
		<State kind="empty" title="No matching recordings">
			{#snippet action()}<Button
					variant="outline"
					command={{
						label: 'Clear filters',
						run: () => {
							query = '';
							filter = 'All';
						},
					}}
				/>{/snippet}
		</State>
	{:else if current && visible.includes(current)}
		<div class="grid gap-2 pt-2">
			<div class="flex items-center gap-2">
				<h3 class="font-semibold">{current.title}</h3>
				<Badge variant="secondary">Transcript</Badge>
			</div>
			<p class="text-sm leading-relaxed">{current.text}</p>
		</div>
	{/if}
</div>
