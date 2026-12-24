<script lang="ts">
	import { RadioGroup } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(''),
		class: className,
		...props
	}: RadioGroup.RootProps = $props();
</script>

<RadioGroup.Root
	bind:ref
	bind:value
	data-slot="radio-group"
	class={cn('grid w-full gap-3', className)}
	{...props}
/>
