<script lang="ts">
	import { RadioGroup } from 'bits-ui';

	import { fieldAttributes, getField } from './field-context.js';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(''),
		class: className,
		...props
	}: RadioGroup.RootProps = $props();
	const field = getField();
</script>

<RadioGroup.Root
	bind:ref
	bind:value
	data-slot="radio-group"
	class={cn('grid w-full gap-3', className)}
	{...props}
	{...fieldAttributes(field, props)}
/>
