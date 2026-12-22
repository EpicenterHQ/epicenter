<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		children,
		class: className,
		...props
	}: HTMLAttributes<HTMLElement> = $props();
</script>

<div data-slot="dialog-body" class={cn('dialog-body', className)} {...props}>
	{@render children?.()}
</div>
