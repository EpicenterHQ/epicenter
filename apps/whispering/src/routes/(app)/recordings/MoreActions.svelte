<script lang="ts">
	import { buttonStyles, DropdownMenu } from '@epicenter/ui';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import type { Snippet } from 'svelte';

	let { label, children }: { label: string; children: Snippet } = $props();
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
		{@render children()}
	</DropdownMenu.Content>
</DropdownMenu.Root>
