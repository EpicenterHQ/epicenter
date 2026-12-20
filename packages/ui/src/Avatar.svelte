<script lang="ts">
	let { name, src, small = false, size = small ? "sm" : "default" }: {
		name: string;
		/** Their picture. Without one, or if it fails to load, the disc shows the letter. */
		src?: string | null;
		small?: boolean;
		size?: "default" | "sm" | "lg";
	} = $props();

	let failed = $state(false);
	const letter = $derived([...name.trim()][0]?.toUpperCase() ?? '');
</script>

<span data-slot="avatar" data-size={size} class="size-8 rounded-full after:rounded-full data-[size=lg]:size-10 data-[size=sm]:size-6 group/avatar relative flex shrink-0 select-none after:absolute after:inset-0 after:border after:border-border after:mix-blend-darken dark:after:mix-blend-lighten" aria-hidden="true">
	{#if src && !failed}
		<img data-slot="avatar-image" class="rounded-full aspect-square size-full object-cover" {src} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => { failed = true; }} />
	{:else}
		<span data-slot="avatar-fallback" class="bg-muted text-muted-foreground rounded-full flex size-full items-center justify-center text-sm group-data-[size=sm]/avatar:text-xs">{letter}</span>
	{/if}
</span>
