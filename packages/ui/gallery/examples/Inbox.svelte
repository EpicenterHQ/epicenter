<script lang="ts">
	import {
		createRovingFocus,
		List,
		Row,
		Section,
		ToggleGroup,
		useCommands,
	} from '@epicenter/ui';

	const focus = createRovingFocus();
	useCommands(() => [
		{ label: 'Next chat', shortcut: 'j', run: focus.next },
		{ label: 'Previous chat', shortcut: 'k', run: focus.previous },
	]);
	const topics = [
		'Review the release notes',
		'Audit the keyboard shortcuts for switching between conversations and returning to a draft',
		'Sketch a quieter inbox',
	];
	let layout = $state('Adaptive');
	let current = $state('');
</script>

<Section title="Conversation list">
	<ToggleGroup.Root
		type="single"
		aria-label="Title wrapping"
		bind:value={layout}
	>
		<ToggleGroup.Item value="Compact">Compact</ToggleGroup.Item>
		<ToggleGroup.Item value="Adaptive">Adaptive</ToggleGroup.Item>
	</ToggleGroup.Root>
	<div class:adaptive={layout === 'Adaptive'}>
		<List {focus} label="Chats">
			{#each topics as title, i}
				<Row
					command={{ id: title, label: title, run: () => (current = title) }}
					unread={i === 1}
					corner={['4:22', '3:15', '2:07'][i]}
					current={current === title}
				/>
			{/each}
		</List>
	</div>
	{#if current}<p class="type-meta">{current}</p>{/if}
</Section>

<style>
	.adaptive :global(.row-button) {
		padding-block: 0.25rem;
		min-height: var(--row-height);
	}
	.adaptive :global(.row-title) {
		font-size: 0.9375rem;
		line-height: 1.375rem;
		white-space: normal;
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
</style>
