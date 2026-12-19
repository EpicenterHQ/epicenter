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
	}: Omit<PaneResizerProps, 'child' | 'children'> & { withHandle?: boolean } = $props();
</script>

<PaneResizer bind:ref data-slot="resizable-handle" class={cn('resizable-handle', className)} {...restProps}>
	{#if withHandle}<div class="resizable-handle-grip"></div>{/if}
</PaneResizer>
