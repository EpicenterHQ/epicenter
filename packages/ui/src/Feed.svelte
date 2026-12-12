<!--
	A top-down feed of `Post` entries, separated by hairlines, scrolling with the container
	that holds it. Keeps the keyboard's place via the shared roving cursor: the feed is one
	Tab stop, Arrow keys / J / K / Home / End step through posts that open, and Enter opens one.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { setContext } from 'svelte';
	import Button from './Button.svelte';
	import { createCursor } from './cursor.svelte.js';
	import { feedContextKey, type FeedContext } from './feed-context.js';
	import { useKeyboard } from './keyboard.svelte.js';
	import Spinner from './Spinner.svelte';

	type Load = { label?: string; busy?: boolean; onclick: () => void };

	let { label, more, cursor = $bindable(), children }: {
		/** The feed's name to a screen reader. */
		label: string;
		/** The foot button that loads more posts. */
		more?: Load;
		/** The `value` of the post the keyboard is on. */
		cursor?: string;
		children?: Snippet;
	} = $props();

	let feed = $state<HTMLElement | null>(null);

	/** How tall a post can be and still show whole: the scroller's height less any sticky header padding. */
	function room(post: HTMLElement) {
		let box = post.parentElement;
		while (box && box !== document.body && !/auto|scroll/.test(getComputedStyle(box).overflowY)) {
			box = box.parentElement;
		}
		const scrolls = box && box !== document.body ? box : document.documentElement;
		return scrolls.clientHeight - (parseFloat(getComputedStyle(scrolls).scrollPaddingTop) || 0);
	}

	const roving = createCursor({
		getContainer: () => feed,
		getCursor: () => cursor,
		scrollTarget(container) {
			const link = container.querySelector<HTMLElement>('[data-cursor] .post-link');
			if (!link) return null;
			const post = link.closest<HTMLElement>('.post');
			return {
				focusEl: link,
				scroll: () => {
					// A post taller than the room it has is shown from its top: `nearest` stops at its bottom when stepping up.
					if (post) post.scrollIntoView({ block: post.offsetHeight > room(post) ? 'start' : 'nearest' });
				},
			};
		},
	});

	setContext<FeedContext>(feedContextKey, {
		get cursor() { return cursor; },
		set cursor(value) { if (value !== cursor) cursor = value; },
		get cursorShown() { return roving.cursorShown; },
		claim: () => roving.claim(),
	});

	function stepPost(delta: number) {
		if (!feed) return false;
		const posts = [...feed.querySelectorAll<HTMLElement>('.post[data-value]')];
		if (!posts.length) return false;
		const here = posts.findIndex((post) => post.dataset.value === cursor);
		cursor = posts[Math.max(0, Math.min(posts.length - 1, here + delta))]?.dataset.value;
	}

	useKeyboard(
		{
			j: () => stepPost(1),
			ArrowDown: () => stepPost(1),
			k: () => stepPost(-1),
			ArrowUp: () => stepPost(-1),
			Enter: () => {
				const link = feed?.querySelector<HTMLAnchorElement>('[data-cursor] .post-link');
				if (!link) return false;
				link.click();
			},
		},
		{ lane: 'screen' },
	);

	function move(event: KeyboardEvent & { currentTarget: HTMLElement }) {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const target = event.target as HTMLElement;
		if (!target.matches('.post-link')) return;
		const posts = [...event.currentTarget.querySelectorAll<HTMLElement>('.post[data-value]')];
		const here = posts.indexOf(target.closest<HTMLElement>('.post') as HTMLElement);
		const to = { ArrowDown: here + 1, j: here + 1, ArrowUp: here - 1, k: here - 1, Home: 0, End: posts.length - 1 }[event.key];
		if (to === undefined || !posts.length) return;
		event.preventDefault();
		cursor = posts[Math.max(0, Math.min(posts.length - 1, to))]?.dataset.value;
	}
</script>

<!-- The keys are the posts' own links', caught here as they bubble; the section itself takes no focus. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
	bind:this={feed}
	data-slot="feed"
	data-visited={roving.visited ? '' : undefined}
	class="feed"
	aria-label={label}
	onkeydown={move}
	onfocusin={() => roving.onfocusin()}
	onfocusout={(event) => roving.onfocusout(event)}
>
	<div class="feed-posts">
		{@render children?.()}
	</div>
	{#if more}
		<div class="feed-load">
			<Button variant="plain" disabled={more.busy} onclick={more.onclick}>
				{#if more.busy}<Spinner aria-hidden="true" role="presentation" />{/if}
				{more.label ?? 'Show more'}
			</Button>
		</div>
	{/if}
</section>
