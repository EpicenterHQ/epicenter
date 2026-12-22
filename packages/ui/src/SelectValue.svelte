<script lang="ts">
	import { Select } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...props
	}: Select.ValueProps = $props();
</script>

<Select.Value
	bind:ref
	data-slot="select-value"
	class={cn('truncate', className)}
	{...props}
/>
