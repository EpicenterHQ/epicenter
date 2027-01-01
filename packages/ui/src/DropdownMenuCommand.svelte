<script lang="ts">
	import { type Command, isCommandAvailable } from './commands.js';
	import Item from './DropdownMenuItem.svelte';
	import MenuShortcut from './DropdownMenuShortcut.svelte';
	import { ariaKeyShortcut } from './keyboard.js';
	import { runCommand } from './route.svelte.js';
	import Shortcut from './Shortcut.svelte';
	import Spinner from './Spinner.svelte';

	let {
		command,
		variant,
	}: {
		command: Command;
		variant?: 'default' | 'destructive';
	} = $props();
</script>

<Item
	{variant}
	disabled={!isCommandAvailable(command)}
	aria-busy={command.pending || undefined}
	aria-keyshortcuts={command.shortcut
		? ariaKeyShortcut(command.shortcut)
		: undefined}
	onSelect={() => runCommand(command)}
>
	{#if command.pending}<Spinner aria-hidden="true" role="presentation" />{/if}
	{command.label}
	{#if command.shortcut}
		<MenuShortcut><Shortcut keys={command.shortcut} /></MenuShortcut>
	{/if}
</Item>
