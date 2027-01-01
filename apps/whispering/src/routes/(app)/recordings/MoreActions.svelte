<script lang="ts">
	import { buttonStyles, type Command, DropdownMenu } from '@epicenter/ui';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';

	let {
		label,
		commands,
	}: {
		label: string;
		commands: readonly (Command & { danger?: boolean })[];
	} = $props();
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				aria-label={label}
				class={buttonStyles({ variant: 'ghost', size: 'icon' })}
			>
				<Ellipsis />
			</button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" aria-label={label} class="min-w-44">
		{#each commands as command (command.label)}
			<DropdownMenu.Command
				{command}
				variant={command.danger ? 'destructive' : 'default'}
			/>
		{/each}
	</DropdownMenu.Content>
</DropdownMenu.Root>
