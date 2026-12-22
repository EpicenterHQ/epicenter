<script lang="ts">
	import CircleIcon from '@lucide/svelte/icons/circle';
	import { RadioGroup } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...props
	}: Omit<RadioGroup.ItemProps, 'child' | 'children'> = $props();
</script>

<RadioGroup.Item
	bind:ref
	{...props}
	data-slot="radio-group-item"
	class={cn(
		'border-input dark:bg-input/30 data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary data-checked:border-primary aria-invalid:aria-checked:border-primary aria-invalid:border-destructive focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 dark:aria-invalid:border-destructive/50 group-has-[:focus-visible]/field-label:not-data-checked:border-input group-has-[:focus-visible]/field-label:data-checked:border-primary group/radio-group-item peer relative flex aspect-square size-4 shrink-0 rounded-full border outline-none group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3',
		className,
	)}
>
	{#snippet children({ checked })}
		<span
			data-slot="radio-group-indicator"
			class="flex size-4 items-center justify-center"
		>
			{#if checked}<CircleIcon
					aria-hidden="true"
					class="bg-primary-foreground absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
				/>{/if}
		</span>
	{/snippet}
</RadioGroup.Item>
