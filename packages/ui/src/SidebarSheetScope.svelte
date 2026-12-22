<script lang="ts">
	import type { Snippet } from 'svelte';

	import { markNativeModal } from './dialog-context.js';
	import { createKeyboardOverlay } from './keyboard.svelte.js';

	let { active, children }: { active: boolean; children: Snippet } = $props();
	markNativeModal();
	createKeyboardOverlay(() => active);
</script>

{@render children()}
