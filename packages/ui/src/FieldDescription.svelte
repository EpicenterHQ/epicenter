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
	data-slot="field-description"
	class={cn('type-meta wrap-anywhere [&_a]:underline', className)}
	{...rest}
>
	{@render children?.()}
</p>
