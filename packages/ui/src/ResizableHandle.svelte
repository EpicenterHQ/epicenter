<!--
	The line between two `ResizablePane`s: drag it, or focus it and use the arrow keys, Home and End. Name it
	with `aria-label`, since a screen reader announces it as a separator with a value. `withHandle` draws a grip.
-->
<script lang="ts">
	import { PaneResizer, type PaneResizerProps } from 'paneforge';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		withHandle = false,
		...restProps
	}: Omit<PaneResizerProps, 'child' | 'children'> & {
		withHandle?: boolean;
	} = $props();
</script>

<PaneResizer
	bind:ref
	data-slot="resizable-handle"
	class={cn(
		'bg-border focus-visible:ring-ring relative flex w-px items-center justify-center after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:ring-offset-1 focus-visible:outline-hidden data-[direction=vertical]:h-px data-[direction=vertical]:w-full data-[direction=vertical]:after:left-0 data-[direction=vertical]:after:h-1 data-[direction=vertical]:after:w-full data-[direction=vertical]:after:translate-x-0 data-[direction=vertical]:after:-translate-y-1/2 [&[data-direction=vertical]>div]:rotate-90',
		'after:w-3 data-[direction=vertical]:after:h-3 pointer-coarse:after:w-6 pointer-coarse:data-[direction=vertical]:after:h-6',
		className,
	)}
	{...restProps}
>
	{#if withHandle}<div
			class="bg-border z-10 flex h-6 w-1 shrink-0 rounded-lg"
		></div>{/if}
</PaneResizer>
