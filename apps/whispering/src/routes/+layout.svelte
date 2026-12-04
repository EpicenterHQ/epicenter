<!--
	The main window and the pill share this stylesheet and need Tauri to run.
-->
<script lang="ts">
	import { isTauri } from '@tauri-apps/api/core';
	import '../app.css';

	let { children } = $props();
</script>

{#if isTauri()}
	{@render children()}
{:else}
	<main class="p-6">
		<h1 class="text-lg font-semibold">Open Whispering in the desktop app</h1>
	</main>
{/if}
