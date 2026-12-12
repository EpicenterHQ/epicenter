<!--
	One thing, opened: an email, a note, a flight, a word. Its title, a meta line, an optional big `lede` (a
	price, a pair of times), `facts` as label and value pairs, then the body. The width, the padding, the safe
	areas and the phone's Back are the Page's: `back` is hidden in the open pane while Panes shows both, and shown everywhere else.
	A note is a Page with no title, whose body is the text box. What you do next goes in a Bar after it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import Button from './Button.svelte';

	let { title, meta, back, facts = [], lede, children }: {
		title?: string;
		/** A line under the title: who and when, a route and its dates. A snippet when it holds a pill. */
		meta?: string | Snippet;
		/** Where Back goes on a phone: a link, or what to do. */
		back?: string | (() => void);
		/** Label and value pairs under the title. */
		facts?: readonly (readonly [label: string, value: string])[];
		/** The one big thing: a price, a pair of times. A `small` inside it is its caption. */
		lede?: Snippet;
		children?: Snippet;
	} = $props();
</script>

<article data-slot="page" class="page">
	{#if back !== undefined}
		<div class="page-back">
			<Button variant="plain" shortcut="Esc" href={typeof back === 'string' ? back : undefined} onclick={typeof back === 'function' ? back : undefined}>
				<ChevronLeftIcon aria-hidden="true" />Back
			</Button>
		</div>
	{/if}
	{#if title || meta !== undefined}
		<header class="page-head">
			{#if title}<h2 class="type-title">{title}</h2>{/if}
			{#if meta !== undefined}
				<p class="page-meta type-meta">{#if typeof meta === 'string'}{meta}{:else}{@render meta()}{/if}</p>
			{/if}
		</header>
	{/if}
	{#if lede}<p class="page-lede">{@render lede()}</p>{/if}
	{#if facts.length}
		<dl class="page-facts">
			{#each facts as [label, value] (label)}
				<div><dt class="type-meta">{label}</dt><dd>{value}</dd></div>
			{/each}
		</dl>
	{/if}
	{#if children}<div class="page-body">{@render children()}</div>{/if}
</article>
