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
	class={cn("group-data-horizontal/tabs:h-9 group/tabs-list inline-flex w-fit items-center justify-center text-muted-foreground group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
		variant === "line" ? "gap-1 bg-transparent p-[3px]" : "inset-group", className)}
	{...restProps}
/>
