<!-- A passive hint. The next key still belongs to the control that armed the sequence. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { defaultKeyboard } from './keyboard.js';
	import { route } from './route.svelte.js';

	let { children, message = '' }: {
		children: Snippet<[string]>;
		message?: string;
	} = $props();

	let prefix = $state<string | null>(null);
	$effect(() => defaultKeyboard.subscribeChord(key => { prefix = key; }));
	$effect(() => {
		void route.hash;
		defaultKeyboard.cancelChord();
	});
</script>

{#if prefix || message}
	<div role="status" data-slot="keyboard-guide"
		class="pointer-events-none fixed inset-x-3 top-4 z-50 mx-auto w-fit max-w-[min(36rem,90vw)] max-h-[80dvh] overflow-hidden rounded-xl border border-border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-lg">
		{#if prefix}
			{@render children(prefix)}
			<span class="type-meta">Esc cancels</span>
		{:else}
			{message}
		{/if}
	</div>
{/if}
