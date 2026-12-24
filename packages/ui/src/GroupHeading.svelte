<script module lang="ts">
	import type { Snippet } from 'svelte';

	export type HeadingProps = {
		title?: string | Snippet;
		description?: string | Snippet;
		/** Independent control beside the heading. */
		action?: Snippet;
		/** Heading depth in the surrounding page. Defaults to 2. */
		level?: 1 | 2 | 3 | 4 | 5 | 6;
	};
</script>

<script lang="ts">
	let { title, description, action, level = 2 }: HeadingProps = $props();
</script>

{#if title || description || action}
	<div class="flex min-w-0 flex-wrap items-start gap-3">
		{#if title || description}
			<div class="grid min-w-0 flex-[1_1_12rem] gap-1 wrap-anywhere">
				{#if title}
					<svelte:element this={`h${level}`} class="type-heading">
						{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}
					</svelte:element>
				{/if}
				{#if description}
					<div class="type-meta">
						{#if typeof description === 'string'}{description}{:else}{@render description()}{/if}
					</div>
				{/if}
			</div>
		{/if}
		{@render action?.()}
	</div>
{/if}
