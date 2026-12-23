<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['tbody'] & {
		ref?: HTMLElementTagNameMap['tbody'] | null;
	} = $props();
</script>

<tbody
	bind:this={ref}
	{...props}
	data-slot="table-body"
	class={cn('[&>tr:last-child]:border-0', className)}
>
	{@render children?.()}
</tbody>
