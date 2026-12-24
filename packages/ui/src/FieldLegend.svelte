<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		variant = 'legend',
		children,
		...rest
	}: HTMLAttributes<HTMLLegendElement> & {
		ref?: HTMLLegendElement | null;
		variant?: 'legend' | 'label';
	} = $props();
</script>

<legend
	bind:this={ref}
	data-slot="field-legend"
	data-variant={variant}
	class={cn('mb-2 font-medium data-[variant=label]:text-sm', className)}
	{...rest}
>
	{@render children?.()}
</legend>
