<script lang="ts">
	import Brand from './Brand.svelte';

	let { developer }: { developer: boolean } = $props();
</script>

<footer class="wrap">
	<div>
		<Brand {developer} size={24} />
		<p>Where one person’s software lives.</p>
	</div>
	<nav aria-label="Footer navigation">
		<a href="https://epicenter.so/whispering/">Whispering</a>
		<a rel="external" href="https://epicenter.so/ui/">Epicenter UI</a>
		<a href="https://github.com/EpicenterHQ/epicenter">GitHub</a>
		<a href="https://go.epicenter.so/discord">Discord</a>
		<a href="https://github.com/EpicenterHQ/epicenter#license">AGPL</a>
	</nav>
	{#if developer}
		<a class="company" href="https://epicenter.so/">
			← Epicenter.so · Why personal software?
		</a>
	{/if}
</footer>

<style>
	.company {
		flex-basis: 100%;
		text-align: center;
		padding: 8px 0;
		font-size: 14px;
		color: var(--muted-foreground);
	}
	.company:hover {
		color: var(--foreground);
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 16px 12px;
		min-height: 72px;
		padding-block: 16px;
	}
	p {
		margin-top: 6px;
		color: var(--muted-foreground);
		font-size: 14px;
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 24px;
		color: var(--muted-foreground);
		font-size: 14px;
	}
	nav a:hover {
		color: var(--foreground);
	}
	@media (max-width: 760px) {
		nav {
			column-gap: 16px;
		}
	}
</style>
