<script lang="ts">
	import { isTauri } from '@tauri-apps/api/core';
	import '../app.css';

	let { children } = $props();
</script>

{#if isTauri()}
	{@render children()}
{:else}
	{#await import('#lib/BrowserHistory.svelte')}
		<p class="p-6">Opening Whispering…</p>
	{:then browser}
		<browser.default />
	{:catch error}
		<p class="p-6" role="alert">Could not load Whispering. {error.message}</p>
	{/await}
{/if}
