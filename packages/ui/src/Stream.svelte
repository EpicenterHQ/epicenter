<!--
	Things read in order, each complete in place: the messages of a conversation, the posts of a feed. One block,
	two looks. Each thing is an Entry; other things, such as an approval request, may sit between entries.

	`bubbles`: oldest at the top, mine on the right in the app's colour. The stream is its own scroll area and
	stays at the newest unless you have scrolled up. `older` is the button at the top that loads earlier ones,
	and the stream holds its place while they arrive. `top` is a line above everything, such as a Gist.

	`posts`: flat, a line between, the avatar on the left, newest at the top; it scrolls with what holds it.
	`more` is the foot that loads more. Posts keep the keyboard's place as a List does: the stream is one Tab
	stop, the arrow keys, J and K, Home and End move among the posts that open, and Enter opens one.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { setContext } from 'svelte';
	import Button from './Button.svelte';
	import { useKeyboard } from './keyboard.svelte.js';
	import Spinner from './Spinner.svelte';
	import { streamContextKey, type StreamContext } from './stream-context.js';

	type Load = { label?: string; busy?: boolean; onclick: () => void };

	let { look, label, older, more, top, cursor = $bindable(), children }: {
		look: 'bubbles' | 'posts';
		/** The stream's name to a screen reader. */
		label: string;
		/** The button at the top of a conversation that loads earlier messages. */
		older?: Load;
		/** The foot of a feed that loads more posts. */
		more?: Load;
		/** A line above everything, such as a Gist. */
		top?: Snippet;
		/** The `value` of the post the keyboard is on. */
		cursor?: string;
		children?: Snippet;
	} = $props();

	let stream = $state<HTMLElement | null>(null);
	// Plain, not state: an entry uncounts itself in an effect's teardown, where Svelte reads state as it was.
	let matches = 0;
	let cursorShown = $state(false);
	let visited = $state(false);
	let inside = false;

	setContext<StreamContext>(streamContextKey, {
		get look() { return look; },
		get cursor() { return cursor; },
		set cursor(value) { if (value !== cursor) cursor = value; },
		get cursorShown() { return cursorShown; },
		claim() {
			matches++;
			cursorShown = true;
			return () => {
				matches--;
				cursorShown = matches > 0;
			};
		},
	});

	// A conversation stays at the newest while you are there, and stays where you are when you have scrolled up.
	let follow = true;
	// How far from the end the view was when earlier messages were asked for, to put it back once they arrive.
	let held: number | undefined;
	function settle() {
		if (!stream || look !== 'bubbles') return;
		if (held !== undefined) {
			stream.scrollTop = stream.scrollHeight - held;
			held = undefined;
		} else if (follow) stream.scrollTop = stream.scrollHeight;
	}
	function watch(entries: HTMLElement) {
		const observer = new ResizeObserver(settle);
		observer.observe(entries);
		return () => observer.disconnect();
	}

	/** How tall a post can be and still show whole: the height of what scrolls it, less what a sticky header keeps. */
	function room(entry: HTMLElement) {
		let box = entry.parentElement;
		while (box && box !== document.body && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
		const scrolls = box && box !== document.body ? box : document.documentElement;
		return scrolls.clientHeight - (parseFloat(getComputedStyle(scrolls).scrollPaddingTop) || 0);
	}

	// Only a move of the cursor scrolls or takes focus, and focus only if it was already here.
	let previous: string | undefined;
	let first = true;
	$effect(() => {
		const value = cursor;
		if (!stream) return;
		if (first) { first = false; previous = value; return; }
		if (value === previous) return;
		previous = value;
		visited = true;
		const link = stream.querySelector<HTMLElement>('[data-cursor] .entry-link');
		if (!link) return;
		const entry = link.closest<HTMLElement>('.entry');
		// A post taller than the room it has is shown from its top: `nearest` stops at its bottom when stepping up to it.
		if (entry) entry.scrollIntoView({ block: entry.offsetHeight > room(entry) ? 'start' : 'nearest' });
		const active = document.activeElement;
		if (inside && (active === document.body || active === null || stream.contains(active))) link.focus({ preventScroll: true });
	});

	function stepPost(delta: number) {
		if (look !== 'posts' || !stream) return false;
		const posts = [...stream.querySelectorAll<HTMLElement>('.entry[data-value]')];
		if (!posts.length) return false;
		const here = posts.findIndex((entry) => entry.dataset.value === cursor);
		cursor = posts[Math.max(0, Math.min(posts.length - 1, here + delta))]?.dataset.value;
	}

	// For a feed (`posts`), J/K, arrows and Enter step and open from anywhere outside typing/controls.
	useKeyboard(
		() =>
			look === 'posts' && {
				j: () => stepPost(1),
				ArrowDown: () => stepPost(1),
				k: () => stepPost(-1),
				ArrowUp: () => stepPost(-1),
				Enter: () => {
					const link = stream?.querySelector<HTMLAnchorElement>('[data-cursor] .entry-link');
					if (!link) return false;
					link.click();
				},
			},
		{ lane: 'screen' },
	);

	function move(event: KeyboardEvent & { currentTarget: HTMLElement }) {
		if (look !== 'posts' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const target = event.target as HTMLElement;
		if (!target.matches('.entry-link')) return;
		const posts = [...event.currentTarget.querySelectorAll<HTMLElement>('.entry[data-value]')];
		const here = posts.indexOf(target.closest<HTMLElement>('.entry') as HTMLElement);
		const to = { ArrowDown: here + 1, j: here + 1, ArrowUp: here - 1, k: here - 1, Home: 0, End: posts.length - 1 }[event.key];
		if (to === undefined || !posts.length) return;
		event.preventDefault();
		cursor = posts[Math.max(0, Math.min(posts.length - 1, to))]?.dataset.value;
	}
</script>

{#snippet load(load: Load, fallback: string)}
	<Button variant="plain" disabled={load.busy} onclick={() => {
		if (look === 'bubbles' && stream) held = stream.scrollHeight - stream.scrollTop;
		load.onclick();
	}}>
		{#if load.busy}<Spinner aria-hidden="true" role="presentation" />{/if}
		{load.label ?? fallback}
	</Button>
{/snippet}

<!-- The keys are the posts' own links', caught here as they bubble; the section itself takes no focus. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
	bind:this={stream}
	data-slot="stream"
	data-look={look}
	data-visited={visited ? '' : undefined}
	class="stream"
	aria-label={label}
	onscroll={() => {
		if (stream && look === 'bubbles') follow = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
	}}
	onkeydown={move}
	onfocusin={() => { inside = true; visited = true; }}
	onfocusout={(event) => {
		const to = event.relatedTarget as Node | null;
		if ((to && !event.currentTarget.contains(to)) || (!to && (event.target as Node).isConnected)) inside = false;
	}}
>
	{@render top?.()}
	{#if older}<div class="stream-load">{@render load(older, 'Load older')}</div>{/if}
	<div class="stream-entries" {@attach watch}>
		{@render children?.()}
	</div>
	{#if more}<div class="stream-load">{@render load(more, 'Show more')}</div>{/if}
</section>
