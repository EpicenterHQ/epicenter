<script lang="ts">
	import { ToggleGroup } from 'bits-ui';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...props
	}: ToggleGroup.ItemProps = $props();
</script>

<ToggleGroup.Item
	{...props}
	bind:ref
	data-slot="toggle-group-item"
	class={cn(
		'inline-flex shrink-0 items-center justify-center gap-1 px-2 text-sm font-medium whitespace-nowrap outline-none select-none transition-[color,box-shadow] focus-visible:z-10 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*="size-"])]:size-4',
		className
	)}
/>
