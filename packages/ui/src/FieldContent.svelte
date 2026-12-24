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
	data-slot="field-content"
	class={cn(
		'group/field-content flex min-w-0 flex-1 flex-col gap-1 leading-snug',
		className,
	)}
	{...rest}
>
	{@render children?.()}
</div>
