<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['table'] & {
		ref?: HTMLElementTagNameMap['table'] | null;
	} = $props();
</script>

<div data-slot="table-container" class="w-full overflow-x-auto">
	<table
		bind:this={ref}
		{...props}
		data-slot="table-root"
		class={cn('w-full caption-bottom text-sm', className)}
	>
		{@render children?.()}
	</table>
</div>
