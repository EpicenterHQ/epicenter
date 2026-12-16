<script lang="ts">
	import { IconButton, List, Popover, Row } from '@epicenter/ui';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';

	let { label, actions }: {
		label: string;
		actions: { label: string; run: () => void; danger?: boolean; disabled?: boolean }[];
	} = $props();
	let open = $state(false);
</script>

<Popover bind:open {label} align="end">
	{#snippet button(props)}
		<IconButton {...props} {label}><Ellipsis /></IconButton>
	{/snippet}
	<List {label}>
		{#each actions as action (action.label)}
			<Row disabled={action.disabled} onclick={() => { open = false; action.run(); }}>
				<span class:text-destructive={action.danger}>{action.label}</span>
			</Row>
		{/each}
	</List>
</Popover>
