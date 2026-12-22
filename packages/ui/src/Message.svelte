<!--
	One message in a `Thread`. Three mutually exclusive variants:
	- `received` (default): left-aligned muted bubble, capped width.
	- `sent`: right-aligned bubble in the app's primary colour.
	- `prose`: flat and full-width with no bubble, for long Markdown, code blocks, and tables.

	`who` is named above a non-sent message; `when` and `status` ("Sent", "Sending") sit under it,
	with times collapsed across consecutive same-side bubble runs.
-->
<script lang="ts" module>
	export type MessageVariant = 'received' | 'sent' | 'prose';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	import MediaGrid from './MediaGrid.svelte';
	import { clock, moment, type When } from './when.js';

	let {
		variant = 'received',
		who,
		when,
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
		{@render children?.()}
		<MediaGrid {images} />
	</div>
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
