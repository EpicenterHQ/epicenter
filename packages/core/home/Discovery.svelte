<script lang="ts">
	import { Dialog, Disclosure, IconButton, Input, List, ListLabel, Row, State, createPicker, route } from '@epicenter/ui';
	import { Blocks, Database, FileText, Folder, SquareTerminal, X } from '@lucide/svelte';
	import { discover, type Link, type Match } from './discovery.js';

	let { links, open = $bindable() }: { links: Link[]; open: boolean } = $props();
	let input = $state<HTMLInputElement | null>(null);
	function close() {
		open = false;
	}

	const picker: ReturnType<typeof createPicker<Match>> = createPicker({
		results: () => matches.filter(item => !item.folded),
		onselect: item => {
			close();
			location.assign(item.id);
		},
		preselect: (_, query) => query.trim() !== '',
	});
	const matches = $derived(discover(links, picker.query));
	const developer = $derived(matches.filter(item => item.folded));
	const icons = {
		Apps: Blocks, 'Action lists': SquareTerminal, Actions: SquareTerminal,
		Views: Blocks, Collections: Database, Files: Folder, Records: FileText,
	};
	function filter(query: string) {
		picker.query = query;
		input?.focus();
	}
</script>

{#snippet result(item: Match)}
	{@const Icon = icons[item.group]}
	{@const caption = item.detail ? item.detail + ' · ' + item.address : item.address}
	<Row href={item.id} value={item.id} current={item.id === route.hash}
		detail={caption ?? (item.related ? item.description : undefined)}>
		{#snippet start()}
			{#if item.group === 'Apps' && item.icon}<img class="size-7 rounded-lg" alt="" src={item.icon} />
			{:else}<Icon size={17} />{/if}
		{/snippet}
		{#if item.address}<span class="whitespace-normal">{item.title}</span>{:else}{item.title}{/if}
		{#snippet end(props)}
			{#if item.group === 'Apps'}
				<IconButton {...props} label="Actions for {item.title}" onclick={() => filter('> ' + item.app + '.')}>
					<SquareTerminal size={16} />
				</IconButton>
			{/if}
		{/snippet}
	</Row>
{/snippet}

<Dialog.Root bind:open shortcuts={{ 'mod+k': close }}>
	<Dialog.Content aria-label="Quick Open">
		<Dialog.Header>
			<div class="flex items-center gap-(--control-gap)">
				<Input type="text" role="searchbox" aria-label="Quick Open" placeholder="Search your Epicenter" autocomplete="off"
					autofocus bind:ref={input} bind:value={picker.query} onkeydown={picker.onkeydown} />
				<IconButton label="Close Quick Open" onclick={close}><X size={16}/></IconButton>
			</div>
		</Dialog.Header>
		<Dialog.Body>
			<List label="Quick Open" variant="menu" bind:cursor={picker.cursor}>
				{#each picker.shown as item, i (item.id)}
					{@const previous = picker.shown[i-1]}
					{#if item.related ? !previous?.related : item.group !== previous?.group}
						<ListLabel>{item.related ? 'Related matches' : item.group}</ListLabel>
					{/if}
					{@render result(item)}
				{:else}
					{#if !developer.length}<State kind="empty">{picker.query ? 'No matches.' : 'No apps or collections yet.'}</State>{/if}
				{/each}
			</List>
			{#if developer.length}
				{#key picker.query}
					<Disclosure summary="Developer actions ({developer.length})" open={developer.some(item => item.id === route.hash)}>
						<List label="Developer actions" variant="menu">
							{#each developer as item (item.id)}{@render result(item)}{/each}
						</List>
					</Disclosure>
				{/key}
			{/if}
		</Dialog.Body>
	</Dialog.Content>
</Dialog.Root>
