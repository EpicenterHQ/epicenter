<!--
	A conversation read in chronological order: oldest at the top, newest at the bottom.
	Each message is a `Message`; other things, such as an approval request or status line,
	may sit between messages.

	Thread follows new messages until you scroll up. For prose it stops at the first line
	so a long reply can grow below the viewport. `older` is the button at the top that loads
	earlier messages, holding your scroll position while they arrive.
	`top` is a line above everything, such as a `Gist`.
-->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	import Button from './Button.svelte';
	import type { Command } from './commands.js';
	import { defaultKeyboard } from './keyboard.js';
	import { createReadingPosition } from './reading-position.js';

	onMount(defaultKeyboard.listen);

	let {
		label,
		older,
		top,
		children,
	}: {
		/** The thread's name to a screen reader. */
		label: string;
		/** The button at the top that loads earlier messages. */
		older?: Extract<Command, { run: () => void }>;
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
		{@const load = older}
		<div class="thread-load">
			<Button
				variant="ghost"
				command={{
					...load,
					run: () => {
						reading.hold();
						load.run();
					},
				}}
			/>
		</div>
	{/if}
	<div class="thread-messages" {@attach reading.watch}>
		{@render children?.()}
	</div>
</section>
