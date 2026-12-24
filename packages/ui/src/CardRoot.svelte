<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		size = 'default',
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		ref?: HTMLDivElement | null;
		size?: 'default' | 'sm';
	} = $props();
</script>

<div
	bind:this={ref}
	data-slot="card"
	data-size={size}
	class={cn(
		'group/card bg-card text-card-foreground border-border flex min-w-0 flex-col gap-4 rounded-lg border py-5 shadow-[0_1px_3px_#0000000d,0_1px_2px_-1px_#0000000d] data-[size=sm]:gap-3 data-[size=sm]:py-3',
		className,
	)}
	{...rest}
>
	{@render children?.()}
</div>
