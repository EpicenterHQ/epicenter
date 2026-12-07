<!--
	One group of settings: a heading, a line about it when one helps, and
	its rows in one card with a thin line between them. In Settings a
	section of the page has its own heading, so a card there has a smaller
	one (`level` 3), or none when it is the section's only card. A row is a
	`SettingsRow`; anything wider, like a text box, goes in a `div` with
	the same padding (`px-4 py-3.5`).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		level = 2,
		description,
		children,
	}: {
		title?: string;
		level?: 2 | 3;
		/** A line under the heading; a snippet when it needs markup. */
		description?: string | Snippet;
		children: Snippet;
	} = $props();
</script>

<section class="flex flex-col gap-3">
	{#if title || description}
		<div class="flex flex-col gap-1">
			{#if title}
				<svelte:element this={`h${level}`} class={level === 2 ? 'text-base font-semibold' : 'text-sm font-semibold'}>
					{title}
				</svelte:element>
			{/if}
			{#if typeof description === 'string'}
				<p class="text-sm text-muted-foreground">{description}</p>
			{:else if description}
				<p class="text-sm text-muted-foreground">{@render description()}</p>
			{/if}
		</div>
	{/if}
	<div
		class="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-card text-card-foreground shadow-xs ring-1 ring-foreground/10"
	>
		{@render children()}
	</div>
</section>
