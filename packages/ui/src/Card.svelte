<!--
	An independent group with its own surface, padding and optional footer.
	The heading works like Section's and can be omitted entirely.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	import GroupHeading, { type HeadingProps } from './GroupHeading.svelte';
	import { cn } from './utils.js';

	let {
		class: className,
		children,
		footer,
		...heading
	}: HeadingProps & {
		class?: string;
		children: Snippet;
		footer?: Snippet;
	} = $props();
</script>

<div
	data-slot="card"
	class={cn('ui-card grid min-w-0 grid-cols-1 content-start gap-4 p-5', className)}
>
	<GroupHeading {...heading} />
	{@render children()}
	{#if footer}
		<div data-slot="card-footer" class="flex flex-wrap items-center gap-2">
			{@render footer()}
		</div>
	{/if}
</div>
