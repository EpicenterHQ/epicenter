<!--
	The top of a page: its name, large, and one line under it saying what
	the page is for. `children` sits at the right, for the page's one action.
	The name is the one `page-title` on any page, so on a change of page it
	moves to where the next page's name is (`onNavigate` in `+layout.svelte`).
-->
<script lang="ts">
	import { SidebarButton } from '@epicenter/ui';
	import type { Snippet } from 'svelte';

	let {
		title,
		description,
		children,
	}: { title: string; description: string; children?: Snippet } = $props();
</script>

<div class="flex flex-wrap items-end justify-between gap-4">
	<div class="flex flex-col gap-1">
		<div class="flex items-center gap-2">
			<SidebarButton />
			<h1
				class="text-3xl font-bold tracking-tight [view-transition-name:page-title]"
			>
				{title}
			</h1>
		</div>
		<p class="text-muted-foreground text-sm">{description}</p>
	</div>
	{@render children?.()}
</div>
