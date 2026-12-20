<script lang="ts">
	import { Tabs as TabsPrimitive } from 'bits-ui';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		variant = "default",
		class: className,
		...restProps
	}: TabsPrimitive.ListProps & {
		variant?: 'default' | 'line';
	} = $props();
</script>

<TabsPrimitive.List
	bind:ref
	data-slot="tabs-list"
	data-variant={variant}
	class={cn("rounded-lg p-[3px] group-data-horizontal/tabs:h-9 data-[variant=line]:rounded-none group/tabs-list inline-flex w-fit items-center justify-center text-muted-foreground group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
		variant === "line" ? "gap-1 bg-transparent" : "bg-muted", className)}
	{...restProps}
/>
