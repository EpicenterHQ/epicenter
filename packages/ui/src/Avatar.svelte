<script lang="ts">
	let {
		name,
		src,
		small = false,
		size = small ? 'sm' : 'default',
	}: {
		name: string;
		/** Their picture. Without one, or if it fails to load, the disc shows the letter. */
		src?: string | null;
		small?: boolean;
		size?: 'default' | 'sm' | 'lg';
	} = $props();

	let failed = $state(false);
	const letter = $derived([...name.trim()][0]?.toUpperCase() ?? '');
</script>

<span
	data-slot="avatar"
	data-size={size}
	class="group/avatar after:border-border relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-6 dark:after:mix-blend-lighten"
	aria-hidden="true"
>
	{#if src && !failed}
		<img
			data-slot="avatar-image"
			class="aspect-square size-full rounded-full object-cover"
			{src}
			alt=""
			loading="lazy"
			referrerpolicy="no-referrer"
			onerror={() => {
				failed = true;
			}}
		/>
	{:else}
		<span
			data-slot="avatar-fallback"
			class="bg-muted text-muted-foreground flex size-full items-center justify-center rounded-full text-sm group-data-[size=sm]/avatar:text-xs"
			>{letter}</span
		>
	{/if}
</span>
