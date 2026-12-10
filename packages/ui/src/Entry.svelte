<!--
	One thing in a Stream: a message or a post. They are the same anatomy, who, when, the words and any
	pictures, and the Stream's look draws it as a bubble or as a flat post.

	In `bubbles`: `mine` puts it on the right in the app's colour; `who` is named above someone else's; `when`
	and `status` ("Sent") sit under it, the time only on the last of a run from the same side. `wide` draws the
	entry flat and full width, for an agent's Markdown, whose tables and code a bubble would squeeze.

	In `posts`: `avatar`, `who` and `sub` (a handle) head it, and `href` makes the whole post open, in a new tab.
	`above` is a line over it (a repost, "Hidden: …"); `below` sits under the words (a quoted post).
	`images` are drawn four at most, with the count of the rest on the last.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getContext } from 'svelte';
	import Avatar from './Avatar.svelte';
	import { streamContextKey, type StreamContext } from './stream-context.js';
	import { ago, clock, moment, type When } from './when.js';

	let { mine = false, wide = false, who, sub, when, avatar, href, images = [], status, value, above, below, children }: {
		/** Yours: on the right, in the app's colour. */
		mine?: boolean;
		/** Flat and full width in a conversation, for an agent's Markdown. */
		wide?: boolean;
		who?: string;
		/** A second name after `who`, such as a handle. */
		sub?: string;
		/** A timestamp (an ISO string, milliseconds or a Date), which the look words, or words shown as they are. */
		when?: When | null;
		/** Their picture, in a feed. Without one the avatar is their letter. */
		avatar?: string | null;
		/** Where a post opens. */
		href?: string;
		images?: readonly (string | { src: string; alt?: string })[];
		/** A message's state in words: "Sent", "Sending", "Not sent". */
		status?: string;
		/** Names a post to its Stream's cursor. Without one the entry makes one up. */
		value?: string;
		above?: Snippet;
		below?: Snippet;
		children?: Snippet;
	} = $props();

	const stream = getContext<StreamContext | undefined>(streamContextKey);
	const id = $props.id();
	const posts = $derived(stream?.look === 'posts');
	const spot = $derived(value ?? id);
	const cursor = $derived(posts && href !== undefined && stream?.cursor === spot);
	$effect(() => {
		if (cursor) return stream?.claim();
	});

	const at = $derived(when == null ? undefined : moment(when));
	const whenLabel = $derived(when == null ? '' : at ? (posts ? ago(at) : clock(at)) : String(when));
	/** Four pictures fill the grid; the count of the rest sits on the last. */
	const shown = $derived(images.slice(0, 4).map((image) => (typeof image === 'string' ? { src: image, alt: '' } : image)));
	const rest = $derived(images.length - shown.length);
</script>

{#snippet time()}
	{#if at}<time datetime={at.toISOString()}>{whenLabel}</time>{:else}{whenLabel}{/if}
{/snippet}

{#snippet pictures()}
	{#if shown.length}
		<div class="entry-images" data-count={shown.length}>
			{#each shown as image, index (image.src)}
				<div>
					<img src={image.src} alt={image.alt ?? ''} loading="lazy" referrerpolicy="no-referrer" />
					{#if rest > 0 && index === shown.length - 1}<span class="entry-images-rest">+{rest}</span>{/if}
				</div>
			{/each}
		</div>
	{/if}
{/snippet}

{#if posts}
	<article
		data-slot="entry"
		class="entry"
		data-value={href !== undefined ? spot : undefined}
		data-cursor={cursor ? '' : undefined}
		onfocusin={() => { if (stream && href !== undefined) stream.cursor = spot; }}
	>
		{#if above}<div class="entry-above">{@render above()}</div>{/if}
		<Avatar name={who ?? ''} src={avatar} />
		<div class="entry-main">
			<p class="entry-head">
				{#if who}<span class="entry-who">{who}</span>{/if}
				{#if sub}<span class="entry-sub">{sub}</span>{/if}
				{#if href !== undefined}
					<a class="entry-link" {href} target="_blank" rel="noreferrer" tabindex={cursor || !stream?.cursorShown ? 0 : -1}
						aria-label={whenLabel ? undefined : `Open the post${who ? ` by ${who}` : ''}`}>
						{#if whenLabel}<span aria-hidden="true">·&nbsp;</span>{@render time()}{/if}
					</a>
				{:else if whenLabel}
					<span class="entry-when">·&nbsp;{@render time()}</span>
				{/if}
			</p>
			{#if children}<div class="entry-body">{@render children()}</div>{/if}
			{@render pictures()}
			{#if below}<div class="entry-below">{@render below()}</div>{/if}
		</div>
	</article>
{:else}
	<article data-slot="entry" class="entry" data-mine={mine ? '' : undefined} data-wide={wide ? '' : undefined}>
		{#if above}<div class="entry-above">{@render above()}</div>{/if}
		{#if who && !mine}<p class="entry-who">{who}</p>{/if}
		<div class="entry-body">
			{@render children?.()}
			{@render pictures()}
		</div>
		{#if below}<div class="entry-below">{@render below()}</div>{/if}
		{#if whenLabel || status}
			<p class="entry-meta">
				{#if whenLabel}<span class="entry-when">{@render time()}</span>{/if}
				{#if status}<span class="entry-status">{status}</span>{/if}
			</p>
		{/if}
	</article>
{/if}
