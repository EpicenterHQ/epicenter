<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: HTMLAttributes<HTMLParagraphElement> & {
		ref?: HTMLParagraphElement | null;
	} = $props();
</script>

<p
	bind:this={ref}
	data-slot="card-description"
	class={cn('type-meta min-w-0 wrap-anywhere', className)}
	{...rest}
>
	{@render children?.()}
</p>
