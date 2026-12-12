<!--
	A conversation read in chronological order: oldest at the top, newest at the bottom.
	Each message is a `Message`; other things, such as an approval request or status line,
	may sit between messages.

	The thread is its own scroll area and stays pinned to the newest message unless you have
	scrolled up. `older` is the button at the top that loads earlier messages, holding your
	scroll position while they arrive. `top` is a line above everything, such as a `Gist`.
-->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import Button from './Button.svelte';
	import { defaultKeyboard } from './keyboard.js';
	import { createReadingPosition } from './reading-position.js';
	import Spinner from './Spinner.svelte';

	type Load = { label?: string; busy?: boolean; onclick: () => void };

	onMount(defaultKeyboard.listen);

	let { label, older, top, children }: {
		/** The thread's name to a screen reader. */
		label: string;
		/** The button at the top that loads earlier messages. */
		older?: Load;
		/** A line above everything, such as a `Gist`. */
		top?: Snippet;
		children?: Snippet;
	} = $props();

	const reading = createReadingPosition();

	/** Reveal an item in this thread. With ifLast, later content takes priority.
	 * Use fromTop to include the introductory material above the item. */
	export const reveal = reading.reveal;
	/** Resume following new messages. */
	export const followLatest = reading.followLatest;
</script>

<section
	data-slot="thread"
	class="thread"
	aria-label={label}
	onscroll={reading.scrolled}
>
	{@render top?.()}
	{#if older}
		<div class="thread-load">
			<Button
				variant="plain"
				disabled={older.busy}
				onclick={() => {
					reading.hold();
					older.onclick();
				}}
			>
				{#if older.busy}<Spinner aria-hidden="true" role="presentation" />{/if}
				{older.label ?? 'Load older'}
			</Button>
		</div>
	{/if}
	<div class="thread-messages" {@attach reading.watch}>
		{@render children?.()}
	</div>
</section>
