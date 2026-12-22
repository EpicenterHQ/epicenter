<script lang="ts">
	let { size, developer }: { size: number; developer: boolean } = $props();
</script>

<a href="https://epicenter.so/" class="brand">
	<img src="/favicon.svg" width={size} height={size} alt="" />
	Epicenter{#if developer}<span>.md</span>{/if}
</a>

<style>
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-weight: 650;
		letter-spacing: -0.03em;
	}
	span {
		margin-left: -8px;
		color: var(--muted-foreground);
	}
	img {
		flex: none;
	}
</style>
