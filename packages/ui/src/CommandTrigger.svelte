<script lang="ts" module>
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	import type { Command } from './commands.js';

	export type TriggerProps = Omit<
		HTMLAttributes<HTMLElement>,
		'onclick' | 'children' | 'aria-disabled' | 'aria-keyshortcuts' | 'aria-busy'
	> & {
		command: Command;
		/** The surrounding screen already binds this shortcut. Show the hint only. */
		bound?: boolean;
		ref?: HTMLElement | null;
	};
</script>

<script lang="ts">
	import { isCommandAvailable, runCommand } from './commands.js';
	import { ariaKeyShortcut } from './keyboard.js';
	import { useCommands } from './keyboard.svelte.js';

	let {
		command,
		bound = false,
		ref = $bindable(null),
		children,
		...rest
	}: TriggerProps & { children: Snippet } = $props();
	useCommands(() => [command], {
		when: () => !bound,
		control: () => ref,
	});
	const enabled = $derived(isCommandAvailable(command));
	const attributes = $derived({
		...rest,
		'aria-keyshortcuts': command.shortcut
			? ariaKeyShortcut(command.shortcut)
			: undefined,
		'aria-busy': command.pending || undefined,
		'aria-disabled': !enabled || undefined,
	});
</script>

{#if command.href !== undefined}
	<a
		{...attributes}
		bind:this={ref}
		href={enabled ? command.href : undefined}
		role={enabled ? rest.role : 'link'}
		tabindex={enabled ? rest.tabindex : -1}
	>
		{@render children()}
	</a>
{:else}
	<!-- Pending work blocks activation but preserves keyboard focus. -->
	<button
		{...attributes}
		bind:this={ref}
		type="button"
		disabled={command.disabled}
		onclick={() => runCommand(command)}
	>
		{@render children()}
	</button>
{/if}
