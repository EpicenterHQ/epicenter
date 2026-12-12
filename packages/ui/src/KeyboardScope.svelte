<script lang="ts">
	import type { Snippet } from 'svelte';
	import { createKeyboardOverlay } from './keyboard.svelte.js';

	let { active, children }: { active: boolean; children: Snippet } = $props();
	createKeyboardOverlay(() => active);
</script>

{@render children()}
