<script lang="ts">
	import { Label } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...rest
	}: Label.RootProps = $props();
</script>

<Label.Root
	bind:ref
	data-slot="field-label"
	class={cn(
		'group/field-label peer/field-label group-data-[invalid=true]/field:text-destructive flex w-fit items-center gap-2 text-sm leading-snug font-medium select-none group-data-[disabled=true]/field:opacity-50 peer-disabled:cursor-not-allowed has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col',
		className,
	)}
	{...rest}
/>
