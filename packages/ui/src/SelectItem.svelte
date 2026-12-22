<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import { Select } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		value,
		label = value,
		children,
		...props
	}: Omit<Select.ItemProps, 'child'> = $props();
</script>

<Select.Item
	bind:ref
	data-slot="select-item"
	{value}
	{label}
	class={cn(
		"focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-highlighted:bg-accent data-highlighted:text-accent-foreground relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
		className,
	)}
	{...props}
>
	{#snippet children(state)}
		<span
			class="pointer-events-none absolute right-2 flex size-4 items-center justify-center"
		>
			{#if state.selected}<CheckIcon class="pointer-events-none" />{/if}
		</span>
		<span class="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
			{#if children}{@render children(state)}{:else}{label}{/if}
		</span>
	{/snippet}
</Select.Item>
