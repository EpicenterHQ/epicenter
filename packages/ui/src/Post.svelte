<!--
	One post in a `Feed`: avatar on the left, author (`who`), handle (`sub`), and relative time (`when`)
	on one line, then words, optional images, and optional `above` / `below` slots (such as a repost line
	or quoted post). When `href` is given, the whole post opens in a new tab and participates in the
	`Feed`'s keyboard cursor.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getContext } from 'svelte';
	import Avatar from './Avatar.svelte';
	import { feedContextKey, type FeedContext } from './feed-context.js';
	import MediaGrid from './MediaGrid.svelte';
	import { ago, moment, type When } from './when.js';

	let {
		who,
		sub,
		when,
		avatar,
		href,
		images = [],
		value,
		above,
		below,
		children,
	}: {
		who?: string;
		/** A second name after `who`, such as a handle. */
		sub?: string;
		/** A timestamp (ISO string, milliseconds, or Date) worded as relative time, or plain words. */
		when?: When | null;
		/** Author's picture; without one, `Avatar` renders their letter. */
		avatar?: string | null;
		/** Where the post opens (new tab). */
		href?: string;
		images?: readonly (string | { src: string; alt?: string })[];
		/** Names this post to its `Feed`'s cursor. Without one, the post makes one up. */
		value?: string;
		above?: Snippet;
		below?: Snippet;
		children?: Snippet;
	} = $props();

	const feed = getContext<FeedContext | undefined>(feedContextKey);
	const id = $props.id();
	const spot = $derived(value ?? id);
	const cursor = $derived(href !== undefined && feed?.cursor === spot);
	$effect(() => {
		if (cursor) return feed?.claim();
	});

	const at = $derived(when == null ? undefined : moment(when));
	const whenLabel = $derived(when == null ? '' : at ? ago(at) : String(when));
</script>

{#snippet time()}
	{#if at}<time datetime={at.toISOString()}>{whenLabel}</time>{:else}{whenLabel}{/if}
{/snippet}

<article
	data-slot="post"
	class="post"
	data-value={href !== undefined ? spot : undefined}
	data-cursor={cursor ? '' : undefined}
	onfocusin={() => { if (feed && href !== undefined) feed.cursor = spot; }}
>
	{#if above}<div class="post-above">{@render above()}</div>{/if}
	<Avatar name={who ?? ''} src={avatar} />
	<div class="post-main">
		<p class="post-head">
			{#if who}<span class="post-who">{who}</span>{/if}
			{#if sub}<span class="post-sub">{sub}</span>{/if}
			{#if href !== undefined}
				<a
					class="post-link"
					{href}
					target="_blank"
					rel="noreferrer"
					tabindex={cursor || !feed?.cursorShown ? 0 : -1}
					aria-label={whenLabel ? undefined : `Open the post${who ? ` by ${who}` : ''}`}
				>
					{#if whenLabel}<span aria-hidden="true">·&nbsp;</span>{@render time()}{/if}
				</a>
			{:else if whenLabel}
				<span class="post-when">·&nbsp;{@render time()}</span>
			{/if}
		</p>
		{#if children}<div class="post-body">{@render children()}</div>{/if}
		<MediaGrid {images} />
		{#if below}<div class="post-below">{@render below()}</div>{/if}
	</div>
</article>
