<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';

	import { fieldAttributes, getField } from './field-context.js';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		variant,
		class: className,
		'data-slot': dataSlot = 'textarea',
		...restProps
	}: Omit<HTMLTextareaAttributes, 'children'> & {
		variant?: 'inset';
		ref?: HTMLTextAreaElement | null;
	} = $props();

	const field = getField();
</script>

<textarea
	bind:this={ref}
	data-slot={dataSlot}
	data-variant={variant}
	class={cn(
		'border-input dark:bg-input/30 focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 placeholder:text-muted-foreground flex field-sizing-content min-h-16 w-full rounded-(--control-radius) border bg-transparent px-2.5 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3 md:text-sm',
		className,
	)}
	bind:value
	{...restProps}
	{...fieldAttributes(field, restProps)}></textarea>
