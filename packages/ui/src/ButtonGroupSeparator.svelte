<script lang="ts">
	import { Separator } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		orientation = 'vertical',
		...restProps
	}: Separator.RootProps = $props();
</script>

<Separator.Root
	bind:ref
	data-slot="button-group-separator"
	{orientation}
	class={cn(
		'bg-input relative shrink-0 self-stretch data-horizontal:mx-px data-horizontal:h-px data-horizontal:w-auto data-vertical:my-px data-vertical:h-auto data-vertical:w-px',
		className,
	)}
	{...restProps}
/>
