<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Snippet } from 'svelte';

	import { cn } from './utils.js';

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

<details
	data-slot="collapsible"
	class={cn('group/disclosure', className)}
	bind:open
	{ontoggle}
>
	<summary
		data-slot="collapsible-trigger"
		class="-mx-3 flex min-h-9 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden"
	>
		<ChevronRight
			aria-hidden="true"
			class="size-4 shrink-0 group-open/disclosure:rotate-90 motion-safe:transition-transform"
		/>
		{#if typeof summary === 'string'}{summary}{:else}{@render summary()}{/if}
	</summary>
	<div data-slot="collapsible-content" class="space-y-1 pt-1 pb-2">
		{@render children?.()}
	</div>
</details>
