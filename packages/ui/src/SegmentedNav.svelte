<!-- A small set of destinations. Keep native links so opening in another tab, copying a link and Back work. -->
<script lang="ts">
	let {
		label,
		links,
	}: {
		label: string;
		links: readonly { label: string; href: string; current: boolean }[];
	} = $props();
</script>

<nav aria-label={label} class="groove flex w-full">
	{#each links as link (link.label)}
		<a
			href={link.href}
			aria-current={link.current ? 'page' : undefined}
			data-state={link.current ? 'on' : 'off'}
			class="groove-option inline-flex min-w-0 flex-1 items-center justify-center px-1 text-sm font-(--control-weight) no-underline select-none"
		>
			<span class="truncate">{link.label}</span>
		</a>
	{/each}
</nav>
