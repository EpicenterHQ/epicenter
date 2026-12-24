<script lang="ts">
	import type { ComponentProps } from 'svelte';

	import Label from './Label.svelte';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...rest
	}: ComponentProps<typeof Label> = $props();
</script>

<Label
	bind:ref
	data-slot="field-label"
	class={cn(
		'group/field-label peer/field-label group-data-[invalid=true]/field:text-destructive flex w-fit items-center gap-2 text-sm leading-snug font-medium select-none group-data-[disabled=true]/field:opacity-50 peer-disabled:cursor-not-allowed has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col',
		className,
	)}
	{...rest}
/>
