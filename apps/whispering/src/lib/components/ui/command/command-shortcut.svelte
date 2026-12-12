<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '@epicenter/ui';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: HTMLAttributes<HTMLSpanElement> & { ref?: HTMLSpanElement | null } = $props();
</script>

<span
	bind:this={ref}
	data-slot="command-shortcut"
	class={cn('text-muted-foreground group-data-selected/command-item:text-foreground ml-auto text-xs tracking-widest', className)}
	{...restProps}
>
	{@render children?.()}
</span>
