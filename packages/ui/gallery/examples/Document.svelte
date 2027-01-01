<script lang="ts">
	import { Button, ButtonGroup, Input, Tabs } from '@epicenter/ui';

	let draftTitle = $state('Launch notes');
	let page = $state(1);
</script>

<Tabs.Root value="draft">
	<Tabs.List aria-label="Document">
		<Tabs.Trigger value="draft">Draft</Tabs.Trigger>
		<Tabs.Trigger value="preview">Preview</Tabs.Trigger>
	</Tabs.List>
	<Tabs.Content value="draft">
		<Input aria-label="Draft title" bind:value={draftTitle} />
	</Tabs.Content>
	<Tabs.Content value="preview">
		<p>{draftTitle || 'Untitled'}</p>
	</Tabs.Content>
</Tabs.Root>

<ButtonGroup.Root aria-label="Pages">
	<Button
		variant="outline"
		command={{ label: 'Previous', disabled: page === 1, run: () => page-- }}
	/>
	<ButtonGroup.Text aria-live="polite">{page} / 3</ButtonGroup.Text>
	<Button
		variant="outline"
		command={{ label: 'Next', disabled: page === 3, run: () => page++ }}
	/>
</ButtonGroup.Root>
