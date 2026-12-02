<script lang="ts">
	import * as Command from '@epicenter/ui/command';
	import { getActions } from '#lib/run.ts';
	import { isMac } from '#lib/shortcut.ts';

	const { listing, perform } = getActions();
	let open = $state(false);

	function togglePalette(event: KeyboardEvent) {
		// The shortcut recorder handles keydown during capture.
		if (event.defaultPrevented || event.altKey || event.shiftKey) return;
		const hasModifier = isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		if (!hasModifier || event.key.toLowerCase() !== 'k') return;
		event.preventDefault();
		if (!event.repeat) open = !open;
	}
</script>

<svelte:window onkeydown={togglePalette} />

<!-- Bits UI's Ctrl+K navigation would consume the palette toggle. -->
<Command.Dialog bind:open vimBindings={false} title="Command palette" description="Search for an action to run.">
	<Command.Input aria-label="Search actions" placeholder="Search actions…" />
	<Command.List>
		<Command.Empty>No matching actions.</Command.Empty>
		{#each listing as { name, description, input } (name)}
			{@const needsInput = Object.keys(input.properties ?? {}).length > 0}
			<Command.Item value={name} keywords={[description]} disabled={needsInput} onSelect={() => {
				open = false;
				perform(name);
			}}>
				<span>{description}</span>
				{#if needsInput}
					<Command.Shortcut>Requires input</Command.Shortcut>
				{/if}
			</Command.Item>
		{/each}
	</Command.List>
</Command.Dialog>
