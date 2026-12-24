<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		ref?: HTMLDivElement | null;
	} = $props();
</script>

<div
	bind:this={ref}
	data-slot="card-content"
	class={cn('min-w-0 px-5 group-data-[size=sm]/card:px-3', className)}
	{...rest}
>
	{@render children?.()}
</div>
