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
	data-slot="card-action"
	class={cn(
		'col-start-2 row-span-2 row-start-1 self-start justify-self-end',
		className,
	)}
	{...rest}
>
	{@render children?.()}
</div>
