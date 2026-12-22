<!--
	What you do next, at the bottom of a pane. Either a row of Buttons, the main one first and the rest in
	`end`, or a Reply. The Bar does not know what "next" is: it runs the button's handler or the Reply's
	`onsend`, and the app opens the next one.
-->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	import { defaultKeyboard } from './keyboard.js';

	onMount(defaultKeyboard.listen);

	let {
		label = 'Actions',
		end,
		children,
	}: {
		/** The bar's name to a screen reader. */
		label?: string;
		/** The buttons that are not the main one, at the bar's end. */
		end?: Snippet;
		children?: Snippet;
	} = $props();
</script>

<div data-slot="bar" class="bar" role="group" aria-label={label}>
	{@render children?.()}
	{#if end}<div class="bar-end">{@render end()}</div>{/if}
</div>
