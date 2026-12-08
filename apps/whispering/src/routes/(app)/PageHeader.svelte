<!--
	The top of a page: its name, large, and one line under it saying what
	the page is for. `children` sits at the right, for the page's one action.
	The name is the one `page-title` on any page, so on a change of page it
	moves to where the next page's name is (`onNavigate` in `+layout.svelte`).
-->
<script lang="ts">
	import * as SectionHeader from '#lib/components/ui/section-header/index.ts';
	import type { Snippet } from 'svelte';

	let {
		title,
		description,
		children,
	}: { title: string; description: string; children?: Snippet } = $props();
</script>

<div class="flex flex-wrap items-end justify-between gap-4">
	<SectionHeader.Root>
		<SectionHeader.Title level={1} class="text-3xl font-bold tracking-tight [view-transition-name:page-title]">{title}</SectionHeader.Title>
		<SectionHeader.Description>{description}</SectionHeader.Description>
	</SectionHeader.Root>
	{@render children?.()}
</div>
