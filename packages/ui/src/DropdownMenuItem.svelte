<script lang="ts">
	import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';

	import { type Command, isCommandAvailable, runCommand } from './commands.js';
	import MenuShortcut from './DropdownMenuShortcut.svelte';
	import { ariaKeyShortcut } from './keyboard.js';
	import { getCommandLinkHandler } from './command-links.js';
	import Shortcut from './Shortcut.svelte';
	import Spinner from './Spinner.svelte';
	import { cn } from './utils.js';

	const follow = getCommandLinkHandler();
	let {
		ref = $bindable(null),
		class: className,
		inset,
		variant = 'default',
		command,
	}: Pick<DropdownMenuPrimitive.ItemProps, 'class' | 'ref'> & {
		command: Command;
		inset?: boolean;
		variant?: 'default' | 'destructive';
	} = $props();
</script>

<DropdownMenuPrimitive.Item
	bind:ref
	data-slot="dropdown-menu-item"
	data-inset={inset}
	data-variant={variant}
	class={cn(
		"focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:text-destructive not-data-[variant=destructive]:focus:**:text-accent-foreground group/dropdown-menu-item relative flex min-h-9 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-inset:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
		className,
	)}
	textValue={command.label}
	disabled={!isCommandAvailable(command)}
	aria-busy={command.pending || undefined}
	aria-keyshortcuts={command.shortcut
		? ariaKeyShortcut(command.shortcut)
		: undefined}
	onSelect={() => runCommand(command, follow)}
>
	{#if command.pending}<Spinner aria-hidden="true" role="presentation" />{/if}
	{command.label}
	{#if command.shortcut}
		<MenuShortcut><Shortcut keys={command.shortcut} /></MenuShortcut>
	{/if}
</DropdownMenuPrimitive.Item>
