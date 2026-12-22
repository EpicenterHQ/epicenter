<!--
	Up to four pictures in a `Message` or `Post`: one large (capped height), or a 2-column grid
	with the first of three spanning two rows and a `+N` counter on the fourth when more remain.
-->
<script lang="ts">
	let {
		images,
	}: {
		images: readonly (string | { src: string; alt?: string })[];
	} = $props();

	const shown = $derived(
		images
			.slice(0, 4)
			.map((image) =>
				typeof image === 'string' ? { src: image, alt: '' } : image,
			),
	);
	const rest = $derived(images.length - shown.length);
</script>

{#if shown.length}
	<div class="media-grid" data-count={shown.length}>
		{#each shown as image, index (image.src)}
			<div>
				<img
					src={image.src}
					alt={image.alt ?? ''}
					loading="lazy"
					referrerpolicy="no-referrer"
				/>
				{#if rest > 0 && index === shown.length - 1}<span
						class="media-grid-rest">+{rest}</span
					>{/if}
			</div>
		{/each}
	</div>
{/if}
