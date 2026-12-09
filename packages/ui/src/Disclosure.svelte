<!--
	A section that opens and closes: a 40-high bare button with an arrow that turns, then what it holds.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { cn } from './utils.ts';

	let {
		summary,
		open = $bindable(false),
		children,
		class: className,
		ontoggle,
	}: {
		/** What it is called, as words or a snippet holding a count or a tag. */
		summary: string | Snippet;
		open?: boolean;
		children?: Snippet;
		/** Layout only. */
		class?: string;
		ontoggle?: (event: Event) => void;
	} = $props();
</script>

<details data-slot="disclosure" class={cn('disclosure', className)} bind:open {ontoggle}>
	<summary class="flat disclosure-summary">
		<ChevronRight aria-hidden="true" class="disclosure-arrow" />
		{#if typeof summary === 'string'}{summary}{:else}{@render summary()}{/if}
	</summary>
	<div class="disclosure-body">{@render children?.()}</div>
</details>
