<script lang="ts">
	import {
		Button,
		KeyboardGuide,
		Palette,
		Shortcut,
		Spinner,
	} from '@epicenter/ui';
	const destinations = [
		'Launch notes',
		'Transcript review',
		'Interview outline',
	].map((title) => ({
		title,
		id: title,
		searchText: title,
		href: '#/Commands',
	}));
	let selected = $state('Launch notes');
	let open = $state(false);
	let loading = $state(false);
</script>

<div class="grid gap-4">
	<div class="flex flex-wrap items-center gap-2">
		<Button variant="outline" shortcut="mod+k" onclick={() => (open = true)}
			>Quick Open</Button
		>
		<Button
			variant="ghost"
			shortcut="g h"
			onclick={() => (selected = 'Launch notes')}
		>
			Go home
		</Button>
	</div>
	{#if loading}<Spinner />{:else}<p role="status">Reading {selected}</p>{/if}
</div>
<p class="type-meta mt-4">
	Press <Shortcut keys="g" /> then <Shortcut keys="h" /> to return to Launch notes.
</p>
<KeyboardGuide
	>{#snippet children(prefix)}{prefix} then H to go home{/snippet}</KeyboardGuide
>
<Palette
	label="Quick Open"
	bind:open
	shortcut="mod+k"
	{destinations}
	group="Notes"
	commands={[]}
	scope="notes"
	onselect={async (item) => {
		loading = true;
		await new Promise((resolve) => setTimeout(resolve, 400));
		selected = item.title;
		loading = false;
	}}
/>
