<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['td'] & {
		ref?: HTMLElementTagNameMap['td'] | null;
	} = $props();
</script>

<td
	bind:this={ref}
	{...props}
	data-slot="table-cell"
	class={cn('px-3 py-2 align-middle', className)}
>
	{@render children?.()}
</td>
