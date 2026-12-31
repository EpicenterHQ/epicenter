<!--
	Whispering's three places: Home, History and Settings, which
	lists its own sections. Settings carries a mark while dictation still needs
	something set there; Home says what.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { List, Row } from '@epicenter/ui';

	import studioMicrophone from '#lib/assets/studio-microphone.png';
	import { getDictation } from '#lib/dictation-view.ts';

	import { MAIN_PAGES } from './navigation';

	let { close }: { close: () => void } = $props();
	const dictation = getDictation();

	const unmet = $derived(dictation.needs().length > 0);
</script>

<div class="flex items-center gap-2.5 px-2 pt-1 pb-4">
	<a
		href="/"
		class="flex min-w-0 items-center gap-2.5 rounded-(--control-radius) px-1 py-1"
	>
		<img src={studioMicrophone} alt="" class="size-7 shrink-0 drop-shadow" />
		<span class="truncate text-base font-semibold">Whispering</span>
	</a>
</div>

<List label="Pages" variant="menu">
	{#each MAIN_PAGES as item (item.href)}
		{@const current =
			item.href === '/'
				? page.url.pathname === '/'
				: page.url.pathname.startsWith(item.href)}
		<Row
			command={{
				id: item.href,
				label: item.label,
				run: async () => {
					await goto(item.href);
					close();
				},
			}}
			{current}
		>
			{#snippet start()}<item.icon class="size-4" />{/snippet}
			{#snippet corner()}
				{#if item.href === '/settings' && unmet}
					<span class="text-destructive font-semibold" aria-hidden="true"
						>!</span
					>
					<span class="sr-only">Needs attention</span>
				{/if}
			{/snippet}
		</Row>
	{/each}
</List>
