<!--
	Who a row or an entry is from: a disc with their picture, or the first letter of their name on a colour
	that is always the same for that name. `small` is for a line of text; the default sits beside two lines.
-->
<script lang="ts">
	let { name, src, small = false }: {
		name: string;
		/** Their picture. Without one, or if it fails to load, the disc shows the letter. */
		src?: string | null;
		small?: boolean;
	} = $props();

	let failed = $state(false);
	const letter = $derived([...name.trim()][0]?.toUpperCase() ?? '');
	// The same name always lands on the same colour.
	const hue = $derived([...name].reduce((sum, character) => (sum * 31 + (character.codePointAt(0) ?? 0)) % 360, 7));
</script>

<span data-slot="avatar" class="avatar" data-small={small ? '' : undefined} style:--avatar-hue={hue} aria-hidden="true">
	{#if src && !failed}
		<img {src} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => { failed = true; }} />
	{:else}
		{letter}
	{/if}
</span>
