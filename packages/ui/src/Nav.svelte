<!-- A small set of destinations. Keep native links so opening in another tab, copying a link and Back work. -->
<script lang="ts">
	import type { HTMLAnchorAttributes } from 'svelte/elements';

	let {
		label,
		links,
	}: {
		label: string;
		links: readonly {
			label: string;
			href: string;
			current: boolean;
			onclick?: HTMLAnchorAttributes['onclick'];
		}[];
	} = $props();
</script>

<nav
	data-slot="nav"
	aria-label={label}
	class="destinations inset-group flex w-full"
>
	{#each links as link (link.label)}
		<a
			href={link.href}
			onclick={link.onclick}
			aria-current={link.current ? 'page' : undefined}
			class="inline-flex min-w-0 flex-1 items-center justify-center px-1 text-sm no-underline select-none"
		>
			<span class="truncate">{link.label}</span>
		</a>
	{/each}
</nav>
