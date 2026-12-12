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

	let thread = $state<HTMLElement | null>(null);
	// Stay at the newest while already there, and stay put once the reader scrolls up.
	let follow = true;
	// Distance from the bottom when earlier messages were requested, restored once they arrive.
	let held: number | undefined;

	function settle() {
		if (!thread) return;
		if (held !== undefined) {
			thread.scrollTop = thread.scrollHeight - held;
			held = undefined;
		} else if (follow) {
			thread.scrollTop = thread.scrollHeight;
		}
	}

	function watch(entries: HTMLElement) {
		const observer = new ResizeObserver(settle);
		observer.observe(entries);
		return () => observer.disconnect();
	}
</script>

<section
	bind:this={thread}
	data-slot="thread"
	class="thread"
	aria-label={label}
	onscroll={() => {
		if (thread) follow = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
	}}
>
	{@render top?.()}
	{#if older}
		<div class="thread-load">
			<Button
				variant="plain"
				disabled={older.busy}
				onclick={() => {
					if (thread) held = thread.scrollHeight - thread.scrollTop;
					older.onclick();
				}}
			>
				{#if older.busy}<Spinner aria-hidden="true" role="presentation" />{/if}
				{older.label ?? 'Load older'}
			</Button>
		</div>
	{/if}
	<div class="thread-messages" {@attach watch}>
		{@render children?.()}
	</div>
</section>
