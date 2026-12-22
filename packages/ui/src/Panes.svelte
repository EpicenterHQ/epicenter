<!--
	Layout only: a list beside the thing that is open. Side by side when there is room; one at a time when
	there is not, as on a phone, where `open` says the thing is showing and the list is not. `side` is the
	list's pane, which scrolls; the children are the open thing's pane, a column for a Thread, Feed or Page
	with a Bar under it. The side is 20rem wide unless `--panes-side` says otherwise. Pass `resize` to make the
	line between them a `ResizableHandle`: the side starts at 28% (clamped between `--panes-side-min` and `--panes-side-max`) until someone drags it.
-->
<script lang="ts">
	import { Pane } from 'paneforge';
	import { onMount, type Snippet } from 'svelte';

	import { defaultKeyboard } from './keyboard.js';
	import ResizableHandle from './ResizableHandle.svelte';
	import ResizablePaneGroup from './ResizablePaneGroup.svelte';
	import { cn } from './utils.js';

	onMount(defaultKeyboard.listen);

	let {
		open = false,
		class: className,
		resize,
		side,
		children,
	}: {
		/** Something is open, so one pane at a time shows it rather than the list. */
		open?: boolean;
		class?: string;
		/** Opt into a draggable handle. `autoSaveId` keeps the split on this device; `defaultSize` is the side's percentage. */
		resize?: { label: string; autoSaveId: string; defaultSize?: number };
		side: Snippet;
		children?: Snippet;
	} = $props();
</script>

{#if resize}
	<ResizablePaneGroup
		direction="horizontal"
		autoSaveId={resize.autoSaveId}
		keyboardResizeBy={2}
		data-slot="panes"
		class={cn('panes', className)}
		data-open={open ? '' : undefined}
	>
		<Pane
			class="panes-side"
			defaultSize={resize.defaultSize ?? 28}
			minSize={15}
			maxSize={45}>{@render side()}</Pane
		>
		<ResizableHandle withHandle aria-label={resize.label} />
		<Pane class="panes-main">{@render children?.()}</Pane>
	</ResizablePaneGroup>
{:else}
	<div
		data-slot="panes"
		class={cn('panes', className)}
		data-open={open ? '' : undefined}
	>
		<div class="panes-side">{@render side()}</div>
		<div class="panes-main">{@render children?.()}</div>
	</div>
{/if}
