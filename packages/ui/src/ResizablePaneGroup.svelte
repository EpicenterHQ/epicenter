<!--
	shadcn-svelte's Resizable, on PaneForge: `ResizablePaneGroup` holds `ResizablePane`s with a `ResizableHandle`
	between each pair. A pane's `defaultSize`, `minSize` and `maxSize` are percentages of the group, and
	`autoSaveId` keeps what someone dragged on this device. PaneForge clips each pane, so what scrolls is a
	child of the pane, not the pane.
-->
<script lang="ts">
	import { PaneGroup, type PaneGroupProps } from 'paneforge';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		this: paneGroup = $bindable(),
		class: className,
		...restProps
	}: PaneGroupProps & { this?: PaneGroup } = $props();
</script>

<PaneGroup
	bind:ref
	bind:this={paneGroup}
	data-slot="resizable-pane-group"
	class={cn('resizable-pane-group', className)}
	{...restProps}
/>
