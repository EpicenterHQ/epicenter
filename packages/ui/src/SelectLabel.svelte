<script lang="ts">
	import { Select } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...props
	}: Select.GroupHeadingProps = $props();
</script>

<Select.GroupHeading
	bind:ref
	data-slot="select-label"
	class={cn('text-muted-foreground px-2 py-1.5 text-xs', className)}
	{...props}
/>
