<script lang="ts">
	import { Button, Disclosure, Head, IconButton, Input, List, ListLabel, Row, Shortcut, State, createPicker, route, useKeyboard } from '@epicenter/ui';
	import { Blocks, Database, FileText, Folder, SquareTerminal } from '@lucide/svelte';
	import { tick, untrack, type Snippet } from 'svelte';
	import { discover, type Link, type Match } from './discovery.js';

	let { links, detail = $bindable(), children }: {
		links: Link[];
		detail: boolean;
		children: Snippet;
	} = $props();

	let input = $state<HTMLInputElement | null>(null);
	useKeyboard({ 'mod+k': async () => {
		detail = false;
		await tick();
		input?.focus();
		input?.select();
	} });

	const picker: ReturnType<typeof createPicker<Match>> = createPicker({
		results: () => matches.filter(item => !item.folded),
		onselect: item => follow(item),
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

	// List shortcuts change only the filter. Keep real hrefs for new tabs.
	function follow(item: Link, event?: MouseEvent) {
		if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
		if (item.group === 'Action lists' || item.id === '#/actions' || item.id === '#/apps') {
			event?.preventDefault();
			filter(item.app ? '> ' + item.app + '.' : item.id === '#/actions' ? '> ' : '');
			return;
		}
		if (item.id === route.hash) detail = true;
		if (!event) location.href = item.id;
	}

	// A bookmarked list initializes the search. Opening a detail keeps
	// the current results, including the query that found it.
	$effect(() => {
		const [view, app, action] = route.segments;
		untrack(() => {
			if (view === 'actions' && (!action || !picker.query)) {
				picker.query = app ? '> ' + app + '.' : '> ';
				if (action) picker.cursor = route.hash;
			} else if (!view || view === 'apps') picker.query = '';
		});
	});
</script>

{#snippet result(item: Match)}
	{@const Icon = icons[item.group]}
	{@const caption = item.detail ? item.detail + ' · ' + item.address : item.address}
	<Row href={item.id} value={item.id} current={item.id === route.hash}
		detail={caption ?? (item.related ? item.description : undefined)} onclick={event => follow(item, event)}>
		{#snippet start()}
			{#if item.icon}<img class="size-7 rounded-lg" alt="" src={item.icon} />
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

<Head>
	{#snippet title()}
		<h1 class="app-name flex items-center gap-2"><span class="app-mark"></span>Epicenter</h1>
	{/snippet}
	{#snippet under()}
		<div class="grid w-full gap-3 pb-2">
			<div class="relative">
				<Input type="search" aria-label="Quick Open" placeholder="Find apps and actions" autocomplete="off"
					bind:ref={input} bind:value={picker.query} onkeydown={picker.onkeydown} />
				{#if !picker.query}
					<span class="type-meta pointer-events-none absolute right-4 top-1/2 -translate-y-1/2"><Shortcut keys="mod+k" /></span>
				{/if}
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<Button variant={!picker.query ? 'primary' : 'default'} onclick={() => filter('')}>Home</Button>
				<Button variant={picker.query.trimStart().startsWith('>') ? 'primary' : 'default'} onclick={() => filter('> ')}>Actions</Button>
				<Button variant="plain" href="#/files" onclick={() => detail = true}><Folder size={16}/> Files</Button>
			</div>
			{@render children()}
		</div>
	{/snippet}
</Head>
<div class="px-3 pb-8">
	<List label="Quick Open" variant="nav" bind:cursor={picker.cursor}>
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
				<List label="Developer actions" variant="nav">
					{#each developer as item (item.id)}{@render result(item)}{/each}
				</List>
			</Disclosure>
		{/key}
	{/if}
</div>
