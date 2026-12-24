<script lang="ts">
	import { DropdownMenu, IconButton } from '@epicenter/ui';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';

	let {
		label,
		actions,
	}: {
		label: string;
		actions: {
			label: string;
			run: () => void;
			danger?: boolean;
			disabled?: boolean;
		}[];
	} = $props();
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<IconButton {...props} {label}><Ellipsis /></IconButton>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" aria-label={label} class="min-w-44">
		{#each actions as action (action.label)}
			<DropdownMenu.Item
				disabled={action.disabled}
				variant={action.danger ? 'destructive' : 'default'}
				onSelect={action.run}>{action.label}</DropdownMenu.Item
			>
		{/each}
	</DropdownMenu.Content>
</DropdownMenu.Root>
