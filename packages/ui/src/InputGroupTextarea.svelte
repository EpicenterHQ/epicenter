<script lang="ts">
	import type { ComponentProps } from 'svelte';

	import Textarea from './Textarea.svelte';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		...props
	}: ComponentProps<typeof Textarea> = $props();
</script>

<Textarea
	bind:ref
	data-slot="input-group-control"
	class={cn(
		'flex-1 resize-none rounded-none border-0 bg-transparent py-2 shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent',
		className,
	)}
	bind:value
	{...props}
/>
