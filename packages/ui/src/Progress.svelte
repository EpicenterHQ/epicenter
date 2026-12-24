<script lang="ts">
	import { Progress as ProgressPrimitive } from 'bits-ui';

	import { cn, type WithoutChildrenOrChild } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		max = 100,
		value,
		...restProps
	}: WithoutChildrenOrChild<ProgressPrimitive.RootProps> = $props();
</script>

<ProgressPrimitive.Root
	bind:ref
	data-slot="progress"
	class={cn(
		'bg-muted relative flex h-1.5 w-full items-center overflow-x-hidden rounded-full',
		className,
	)}
	{value}
	{max}
	{...restProps}
>
	<div
		data-slot="progress-indicator"
		class="bg-primary size-full flex-1 transition-all"
		style:transform={value == null
			? undefined
			: `translateX(-${100 - (100 * value) / (max || 1)}%)`}
		class:indeterminate={value == null}
	></div>
</ProgressPrimitive.Root>

<style>
	.indeterminate {
		animation: sweep 1.5s ease-in-out infinite;
	}
	@keyframes sweep {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(100%);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.indeterminate {
			animation: none;
			opacity: 0.45;
		}
	}
</style>
