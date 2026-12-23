<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['th'] & {
		ref?: HTMLElementTagNameMap['th'] | null;
	} = $props();
</script>

<th
	bind:this={ref}
	{...props}
	data-slot="table-head"
	class={cn('px-3 py-2 text-left align-middle font-medium', className)}
>
	{@render children?.()}
</th>
