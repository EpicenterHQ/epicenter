<script lang="ts">
	import { Separator } from 'bits-ui';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		orientation = "vertical",
		...restProps
	}: Separator.RootProps = $props();
</script>

<Separator.Root
	bind:ref
	data-slot="button-group-separator"
	{orientation}
	class={cn(
		"shrink-0 data-horizontal:h-px data-vertical:w-px bg-input relative self-stretch data-horizontal:mx-px data-horizontal:w-auto data-vertical:my-px data-vertical:h-auto",
		className
	)}
	{...restProps}
/>
