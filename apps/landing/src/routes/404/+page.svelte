<script lang="ts">
	import BaseLayout from '../../layouts/BaseLayout.svelte';
</script>

<BaseLayout
	title="Page not found | Epicenter"
	description="There is no page at this address."
	indexed={false}
>
	<main id="main" class="wrap hero">
		<h1 class="display">Page not found.</h1>
		<p>There is no page at this address.</p>
		<a class="cta" href="/">Go to the homepage</a>
	</main>
</BaseLayout>
