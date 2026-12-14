<!-- Preserve links from versions with a separate Kept page. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';

	onMount(() => { void goto('/recordings?kept', { replace: true }); });
</script>
