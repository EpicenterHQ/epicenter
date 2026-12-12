<!--
	Layout only: a list beside the thing that is open. Side by side when there is room; one at a time when
	there is not, as on a phone, where `open` says the thing is showing and the list is not. It draws nothing
	but the line between the two. `side` is the list's pane, which scrolls; the children are the open thing's
	pane, a column for a Thread, Feed or Page with a Bar under it. The side is 20rem wide unless `--panes-side`
	says otherwise.
-->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { defaultKeyboard } from './keyboard.js';
	import { cn } from './utils.js';

	onMount(defaultKeyboard.listen);

	let { open = false, class: className, side, children }: {
		/** Something is open, so one pane at a time shows it rather than the list. */
		open?: boolean;
		class?: string;
		side: Snippet;
		children?: Snippet;
	} = $props();
</script>

<div data-slot="panes" class={cn('panes', className)} data-open={open ? '' : undefined}>
	<div class="panes-side">{@render side()}</div>
	<div class="panes-main">{@render children?.()}</div>
</div>
