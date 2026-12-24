<!--
	A titled group in the page flow. The parent sets the space around it.
	Use Card when the group needs its own boundary and padding.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	import GroupHeading, { type HeadingProps } from './GroupHeading.svelte';
	import { cn } from './utils.js';

	let {
		class: className,
		children,
		...heading
	}: HeadingProps & {
		title: string | Snippet;
		class?: string;
		children: Snippet;
	} = $props();
</script>

<section
	data-slot="section"
	class={cn('grid min-w-0 grid-cols-1 content-start gap-4', className)}
>
	<GroupHeading {...heading} />
	{@render children()}
</section>
