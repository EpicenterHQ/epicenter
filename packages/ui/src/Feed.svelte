<!--
	A top-down feed of `Post` entries, separated by hairlines, scrolling with the container
	that holds it. Keeps the keyboard's place via the shared roving cursor: the feed is one
	Tab stop, Arrow keys / J / K / Home / End step through posts that open, and Enter opens one.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { setContext } from 'svelte';

	import Button, { type Load } from './Button.svelte';
	import { createCursor } from './cursor.svelte.js';
	import { feedContextKey } from './feed-context.js';
	import { useKeyboard } from './keyboard.svelte.js';
	import {
		collectionOwnsNavigation,
		movementLabel,
	} from './list-navigation.js';

	let {
		label,
		more,
		cursor = $bindable(),
		children,
	}: {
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
		while (
			box &&
			box !== document.body &&
			!/auto|scroll/.test(getComputedStyle(box).overflowY)
		) {
			box = box.parentElement;
		}
		const scrolls =
			box && box !== document.body ? box : document.documentElement;
		return (
			scrolls.clientHeight -
			(parseFloat(getComputedStyle(scrolls).scrollPaddingTop) || 0)
		);
	}

	const roving = createCursor({
		getContainer: () => feed,
		get cursor() {
			return cursor;
		},
		set cursor(value) {
			cursor = value;
		},
		scrollTarget(container) {
			const link = container.querySelector<HTMLElement>(
				'[data-cursor] .post-link',
			);
			if (!link) return null;
			const post = link.closest<HTMLElement>('.post');
			return {
				focusEl: link,
				scroll: () => {
					// A post taller than the room it has is shown from its top: `nearest` stops at its bottom when stepping up.
					if (post)
						post.scrollIntoView({
							block: post.offsetHeight > room(post) ? 'start' : 'nearest',
						});
				},
			};
		},
	});

	setContext(feedContextKey, roving);

	function movePost(step: -1 | 1 | 'first' | 'last') {
		if (!feed) return false;
		const posts = [...feed.querySelectorAll<HTMLElement>('.post[data-value]')];
		if (!posts.length) return false;
		const here = posts.findIndex((post) => post.dataset.value === cursor);
		const to =
			step === 'first'
				? 0
				: step === 'last'
					? posts.length - 1
					: Math.max(0, Math.min(posts.length - 1, here + step));
		cursor = posts[to]?.dataset.value;
		return true;
	}

	useKeyboard(
		{
			'g g': (event) =>
				feed && collectionOwnsNavigation(feed, event.target)
					? movePost('first')
					: false,
			'Shift+G': (event) =>
				feed && collectionOwnsNavigation(feed, event.target)
					? movePost('last')
					: false,
			j: (event) =>
				feed && collectionOwnsNavigation(feed, event.target)
					? movePost(1)
					: false,
			k: (event) =>
				feed && collectionOwnsNavigation(feed, event.target)
					? movePost(-1)
					: false,
		},
		{ lane: 'collection', describe: (key) => movementLabel(feed, key) },
	);

	function onPostLink(event: KeyboardEvent) {
		const target = event.target;
		return (
			!event.shiftKey &&
			target instanceof Element &&
			target.matches('.post-link') &&
			!!feed?.contains(target)
		);
	}

	useKeyboard(
		{
			ArrowDown: (event) => (event.shiftKey ? false : movePost(1)),
			ArrowUp: (event) => (event.shiftKey ? false : movePost(-1)),
			Home: (event) => (onPostLink(event) ? movePost('first') : false),
			End: (event) => (onPostLink(event) ? movePost('last') : false),
			Enter: () => {
				const link = feed?.querySelector<HTMLAnchorElement>(
					'[data-cursor] .post-link',
				);
				if (!link) return false;
				link.click();
			},
		},
		{ lane: 'screen' },
	);
</script>

<section
	bind:this={feed}
	data-slot="feed"
	data-visited={roving.visited ? '' : undefined}
	class="feed"
	aria-label={label}
	onfocusin={() => roving.onfocusin()}
	onfocusout={(event) => roving.onfocusout(event)}
>
	<div class="feed-posts">
		{@render children?.()}
	</div>
	{#if more}
		<div class="feed-load">
			<Button variant="ghost" pending={more.busy} onclick={more.onclick}>
				{more.label ?? 'Show more'}
			</Button>
		</div>
	{/if}
</section>
