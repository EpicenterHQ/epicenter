<script lang="ts">
	import {
		Head,
		List,
		Page,
		Panes,
		Row,
		Sidebar,
		SidebarButton,
	} from '@epicenter/ui';
	const notes = [
		{
			title: 'Sound check',
			topic: 'Audio',
			text: 'Try recording in a busy café. Check the names in the transcript.',
		},
		{
			title: 'Interview outline',
			topic: 'Writing',
			text: 'Ask how they discovered the shortcut and when they use it.',
		},
	];
	let topic = $state('All');
	let note = $state.raw<(typeof notes)[number]>();
</script>

<div class="flex h-80">
	<Sidebar label="Topics">
		{#snippet nav(close)}
			<List variant="menu" label="Topics">
				{#each ['All', 'Audio', 'Writing'] as name}
					<Row
						current={name === topic}
						onclick={() => {
							topic = name;
							note = undefined;
							close();
						}}
					>
						{name}
					</Row>
				{/each}
			</List>
		{/snippet}
		<Panes open={!!note}>
			{#snippet side()}
				<Head title={topic + ' notes'}
					>{#snippet start()}<SidebarButton />{/snippet}</Head
				>
				<List label="Notes">
					{#each notes.filter((n) => topic === 'All' || n.topic === topic) as item}
						<Row current={item === note} onclick={() => (note = item)}
							>{item.title}</Row
						>
					{/each}
				</List>
			{/snippet}
			{#if note}
				<Page title={note.title} back={() => (note = undefined)}
					>{note.text}</Page
				>
			{:else}
				<p class="type-meta p-4">Open a note to read it here.</p>
			{/if}
		</Panes>
	</Sidebar>
</div>
