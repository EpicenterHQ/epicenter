<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...props
	}: SvelteHTMLElements['tr'] & {
		ref?: HTMLElementTagNameMap['tr'] | null;
	} = $props();
</script>

<tr
	bind:this={ref}
	{...props}
	data-slot="table-row"
	class={cn('border-b border-border transition-colors data-[state=selected]:bg-muted', className)}
>
	{@render children?.()}
</tr>
