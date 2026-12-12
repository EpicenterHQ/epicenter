<!--
	Whispering's four places: Home, Recordings, Clean up, and Settings, which
	lists its own sections. Settings carries a mark while dictation still needs
	something set there; Home says what.
-->
<script lang="ts">
	import { cn } from '@epicenter/ui';
	import { page } from '$app/state';
	import studioMicrophone from '#lib/assets/studio-microphone.png';
	import { getDictation } from '#lib/dictation-view.ts';
	import { MAIN_PAGES, SETTINGS_PAGE } from './navigation';

	const dictation = getDictation();

	const PLACES = [...MAIN_PAGES, SETTINGS_PAGE];

	const unmet = $derived(dictation.needs().length > 0);
</script>

<div class="flex items-center gap-2.5 px-2 pb-4 pt-1">
	<a href="/" class="flex min-w-0 items-center gap-2.5 rounded-md px-1 py-1">
		<img src={studioMicrophone} alt="" class="size-7 shrink-0 drop-shadow" />
		<span class="truncate text-base font-semibold">Whispering</span>
	</a>
</div>

<nav aria-label="Pages" class="flex flex-col gap-1 px-1 text-sm">
	{#each PLACES as item (item.href)}
		{@const active =
			item.href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(item.href)}
		<a
			href={item.href}
			aria-current={active ? 'page' : undefined}
			class={cn(
				'flex items-center gap-2.5 rounded-md px-2.5 py-2 transition-colors',
				active
					? 'bg-secondary font-medium text-foreground'
					: 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
			)}
		>
			<item.icon class="size-4 shrink-0" />
			<span class="min-w-0 flex-1 truncate">{item.label}</span>
			{#if item.href === SETTINGS_PAGE.href && unmet}
				<span class="font-semibold text-destructive" aria-hidden="true">!</span>
				<span class="sr-only">Needs attention</span>
			{/if}
		</a>
	{/each}
</nav>
