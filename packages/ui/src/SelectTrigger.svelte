<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { Select } from 'bits-ui';

	import { fieldAttributes, getField } from './field-context.js';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		size = 'default',
		class: className,
		hasValue,
		children,
		...rest
	}: Omit<Select.TriggerProps, 'child'> & {
		size?: 'default' | 'sm';
		/** An empty string can name a real choice, such as the system microphone. */
		hasValue?: boolean;
	} = $props();

	const field = getField();
</script>

<Select.Trigger
	bind:ref
	data-slot="select-trigger"
	data-size={size}
	class={cn(
		"border-input data-placeholder:text-muted-foreground dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 flex w-fit items-center justify-between gap-1.5 rounded-md border bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
		className,
	)}
	{...rest}
	{...fieldAttributes(field, rest)}
>
	{#snippet child({ props })}
		<button
			{...props}
			data-placeholder={hasValue ? undefined : props['data-placeholder']}
		>
			{@render children?.()}
			<ChevronDownIcon
				class="text-muted-foreground pointer-events-none size-4"
			/>
		</button>
	{/snippet}
</Select.Trigger>
