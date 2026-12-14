<!-- Tools above a List, outside its keyboard cursor. Give start the same control as the rows. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { rowContent } from './list-context.js';
	import { cn } from './utils.js';

	let { start, children }: { start?: Snippet; children: Snippet } = $props();
</script>

<div data-slot="list-header" class="list-header">
	{#if start}<div class="list-header-start">{@render start()}</div>{/if}
	<div class={cn(
		rowContent,
		!start && 'px-(--toolbar-padding)',
		'flex flex-wrap items-center gap-(--control-gap)',
	)}>
		{@render children()}
	</div>
</div>
