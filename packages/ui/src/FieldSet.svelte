<script lang="ts">
	import type { HTMLFieldsetAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: HTMLFieldsetAttributes & {
		ref?: HTMLFieldSetElement | null;
	} = $props();
</script>

<fieldset
	bind:this={ref}
	data-slot="field-set"
	class={cn('flex min-w-0 flex-col gap-4', className)}
	{...rest}
>
	{@render children?.()}
</fieldset>
