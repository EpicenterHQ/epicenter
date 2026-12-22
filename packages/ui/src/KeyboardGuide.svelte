<!-- A passive hint. The next key still belongs to the control that armed the sequence. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { createSubscriber } from 'svelte/reactivity';

	import { defaultKeyboard } from './keyboard.js';

	let {
		children,
		message = '',
	}: {
		children: Snippet<[string]>;
		message?: string;
	} = $props();

	const subscribeChord = createSubscriber((update) =>
		defaultKeyboard.subscribeChord(() => update()),
	);
	const prefix = $derived.by(() => {
		subscribeChord();
		return defaultKeyboard.pendingChord();
	});
</script>

{#if prefix || message}
	<div
		role="status"
		data-slot="keyboard-guide"
		class="border-border bg-popover text-popover-foreground pointer-events-none fixed inset-x-3 top-4 z-50 mx-auto max-h-[80dvh] w-fit max-w-[min(36rem,90vw)] overflow-hidden rounded-xl border px-4 py-3 text-sm shadow-lg"
	>
		{#if prefix}
			{@render children(prefix)}
			<span class="type-meta">Esc cancels</span>
		{:else}
			{message}
		{/if}
	</div>
{/if}
