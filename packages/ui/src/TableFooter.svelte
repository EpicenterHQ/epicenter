<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['tfoot'] & {
		ref?: HTMLElementTagNameMap['tfoot'] | null;
	} = $props();
</script>

<tfoot
	bind:this={ref}
	{...props}
	data-slot="table-footer"
	class={cn('border-t border-border bg-muted font-medium', className)}
>
	{@render children?.()}
</tfoot>
