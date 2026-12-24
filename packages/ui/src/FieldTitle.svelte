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
	data-slot="field-title"
	class={cn('flex w-fit items-center gap-2 text-sm font-medium', className)}
	{...rest}
>
	{@render children?.()}
</div>
