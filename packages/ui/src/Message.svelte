<!--
	One message in a `Thread`. Three mutually exclusive variants:
	- `received` (default): left-aligned muted bubble, capped width.
	- `sent`: right-aligned bubble in the app's primary colour.
	- `prose`: flat and full-width with no bubble, for long Markdown, code blocks, and tables.

	`who` is named above a non-sent message; `reply` quotes an earlier message inside the bubble;
	`reactions` sits snugly under the bubble; `when` and `status` ("Sent", "Sending") sit last,
	with times collapsed across consecutive same-side bubble runs.
-->
<script lang="ts" module>
	export type MessageVariant = 'received' | 'sent' | 'prose';
	export type MessageReply = { who?: string; text: string };
	export type MessageReaction = { emoji: string; count?: number };
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	import MediaGrid from './MediaGrid.svelte';
	import { clock, moment, type When } from './when.js';

	let {
		variant = 'received',
		who,
		when,
		reply,
		reactions = [],
		images = [],
		status,
		above,
		below,
		children,
	}: {
		/** Message style: incoming bubble (`'received'`), outgoing bubble (`'sent'`), or flat full-width prose (`'prose'`). */
		variant?: MessageVariant;
		who?: string;
		/** A timestamp (ISO string, milliseconds, or Date) worded as a conversation time, or plain words. */
		when?: When | null;
		/** An earlier message quoted at the top of this bubble. */
		reply?: MessageReply;
		/** Aggregated emoji reactions shown directly beneath the bubble. */
		reactions?: readonly MessageReaction[];
		images?: readonly (string | { src: string; alt?: string })[];
		/** A message's state in words: "Sent", "Sending", "Not sent". */
		status?: string;
		above?: Snippet;
		below?: Snippet;
		children?: Snippet;
	} = $props();

	const at = $derived(when == null ? undefined : moment(when));
	const whenLabel = $derived(when == null ? '' : at ? clock(at) : String(when));
</script>

<article data-slot="message" class="thread-message" data-variant={variant}>
	{#if above}<div class="thread-message-above">{@render above()}</div>{/if}
	{#if who && variant !== 'sent'}<p class="thread-message-who">{who}</p>{/if}
	<div class="thread-message-body">
		{#if reply}
			<div class="thread-message-reply">
				{#if reply.who}<span class="thread-message-reply-who">{reply.who}</span
					>{/if}
				<span class="thread-message-reply-text">{reply.text}</span>
			</div>
		{/if}
		{#if children}<div class="thread-message-content">
				{@render children()}
			</div>{/if}
		<MediaGrid {images} />
	</div>
	{#if reactions.length}
		<div class="thread-message-reactions" aria-label="Reactions">
			{#each reactions as reaction (reaction.emoji)}
				<span class="thread-message-reaction"
					>{reaction.emoji}{#if reaction.count && reaction.count > 1}<span
							>{reaction.count}</span
						>{/if}</span
				>
			{/each}
		</div>
	{/if}
	{#if below}<div class="thread-message-below">{@render below()}</div>{/if}
	{#if whenLabel || status}
		<p class="thread-message-meta">
			{#if whenLabel}
				<span class="thread-message-when">
					{#if at}<time datetime={at.toISOString()}>{whenLabel}</time
						>{:else}{whenLabel}{/if}
				</span>
			{/if}
			{#if status}<span class="thread-message-status">{status}</span>{/if}
		</p>
	{/if}
</article>
