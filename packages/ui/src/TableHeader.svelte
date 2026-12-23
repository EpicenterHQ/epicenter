<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['thead'] & {
		ref?: HTMLElementTagNameMap['thead'] | null;
	} = $props();
</script>

<thead
	bind:this={ref}
	{...props}
	data-slot="table-header"
	class={cn('border-b border-border', className)}
>
	{@render children?.()}
</thead>
