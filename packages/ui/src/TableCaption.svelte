<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['caption'] & {
		ref?: HTMLElementTagNameMap['caption'] | null;
	} = $props();
</script>

<caption
	bind:this={ref}
	{...props}
	data-slot="table-caption"
	class={cn('type-meta pt-2 text-left', className)}
>
	{@render children?.()}
</caption>
