<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		ref?: HTMLDivElement | null;
	} = $props();
</script>

<div
	bind:this={ref}
	data-slot="field-separator"
	data-content={!!children}
	class={cn('relative flex items-center justify-center text-sm', className)}
	{...rest}
>
	<div class="absolute inset-x-0 top-1/2 border-t" aria-hidden="true"></div>
	{#if children}
		<span
			data-slot="field-separator-content"
			class="bg-background relative px-2"
		>
			{@render children()}
		</span>
	{/if}
</div>
