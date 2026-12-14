<script lang="ts">
	import { Button, Disclosure, IconButton, Input, List, ListLabel, Row, Shortcut, Sidebar, SidebarButton, State, route, useKeyboard } from '@epicenter/ui';
	import { MutationCache, QueryClient, createQuery, createMutation } from '@tanstack/svelte-query';
	import { ArrowLeft, ArrowUpRight, Blocks, ChevronRight, Database, Folder, FileText, LayoutGrid, Search, SquareTerminal, Star, Table2 } from '@lucide/svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { execution, failureTitle, Submission } from './execution.js';
	import Action from './Action.svelte';
	import Discovery from './Discovery.svelte';
	import { catalogLinks, discover, type AppLink, type Link, views } from './discovery.js';
	import Records from './Records.svelte';
	import { filePath, read, type Catalog, type Entry, type Rows } from './model.js';

	const favoritesKey = 'epicenter.home.favoriteCollections';
	function readFavorites(): string[] {
		try {
			const names: unknown = JSON.parse(localStorage.getItem(favoritesKey) ?? '[]');
			if (Array.isArray(names)) return names.filter(name => typeof name === 'string');
		} catch {
			// Missing or disabled storage starts with an empty sidebar section.
		}
		return [];
	}

	function displayName(name: string) {
		return name.charAt(0).toUpperCase() + name.slice(1);
	}

	const client = new QueryClient({
		mutationCache: new MutationCache({
			onSettled: (_data, _error, request, _context, _mutation, { client }) => {
				if (request instanceof Submission && request.readOnly) return;
				return client.invalidateQueries();
			},
		}),
		defaultOptions: {
			queries: { retry: false, networkMode: 'always', refetchOnWindowFocus: false, gcTime: 0 },
			mutations: { networkMode: 'always', gcTime: 0 },
		},
	});
	const catalog = createQuery(() => ({
		queryKey: ['home'], staleTime: 'static', queryFn: ({ signal }) => read<Catalog>('catalog.json', signal),
	}), () => client);
	const home = $derived(catalog.data);
	const view = $derived(route.segments[0] ?? 'apps');
	const parts = $derived(route.segments.slice(1));
	const app = $derived(view === 'actions' ? home?.apps.find(a => a.name === parts[0]) : undefined);
	const action = $derived(app?.actions.find(a => a.name === parts[1]));
	const collection = $derived(view === 'data' ? home?.collections.find(c => c.name === parts[0]) : undefined);
	const folder = $derived(view === 'files' ? filePath(parts) : '');
	const files = createQuery(() => ({
		queryKey: ['files',folder], enabled: view === 'files',
		queryFn: ({ signal }) => read<Entry[]>('folders/' + (folder ? folder + '/' : ''),signal),
	}), () => client);
	const records = createQuery(() => ({
		queryKey: ['data',collection?.name], enabled: view === 'data' && !!collection,
		queryFn: ({ signal }) => read<Rows>('data/' + collection!.name,signal),
	}), () => client);
	const back = $derived(parts.length ? route.href(view, ...parts.slice(0,-1)) : undefined);
	const section = $derived(views.find(item => item.id === '#/' + view));
	const icons = { Apps: LayoutGrid, Data: Database, Actions: SquareTerminal, Files: Folder };
	const catalogItems = $derived(home ? catalogLinks(home) : []);
	const directory = $derived(catalogItems.filter((item): item is AppLink => item.group === 'Apps' || item.group === 'Action lists'));
	const collections = $derived(catalogItems.filter(item => item.group === 'Collections'));
	const entries = $derived((files.data ?? []).map(entry => ({
		...entry, href: entryHref(entry),
	})));
	const context = $derived.by((): Link[] => {
		if (view === 'files') return entries.map(f => ({ id:f.href, title:f.name, group:'Files' }));
		if (collection) return (records.data ?? []).flatMap(r => r.error ? [] :
			[{ id: route.href('data',collection.name,r.data.id), title:recordTitle(r.data), group:'Records' }]);
		return [];
	});

	function entryHref(entry: Entry) {
		const path = [...parts,entry.name];
		return entry.folder ? route.href('files',...path) : '/files/' + filePath(path);
	}
	function recordTitle(row: { id: string; body: string }) {
		return ('title' in row && typeof row.title === 'string' && row.title) || row.body.slice(0,80).split('\n')[0] || row.id;
	}

	const unchecked = new SvelteSet<string>();
	let update = $state.raw<unknown>();
	const runner = execution(client, unchecked, value => { update = value; });
	const call = createMutation(() => runner.options, () => client);
	const last = $derived(call.variables);
	const status = $derived.by(() => {
		if (call.isPending) return 'Running';
		if (call.error) return failureTitle(call.error, last?.readOnly);
		if (!call.isSuccess) return '';
		// A successful reply may still describe a held or unconfirmed send.
		return last?.review === 'send' ? 'Response received' : 'Succeeded';
	});

	const record = $derived(collection && parts[1] ? records.data?.find(row => row.data?.id === parts[1])?.data : undefined);
	const entry = $derived(app && action ? catalogItems.find(item => item.address === app.name + '.' + action.name) : undefined);
	const title = $derived.by(() => {
		if (record) {
			return 'title' in record && typeof record.title === 'string' && record.title
				? record.title : record.id;
		}
		if (app && entry) return displayName(app.name) + ' · ' + entry.title;
		if (view === 'files' && parts.length) return parts.at(-1);
		return displayName(parts.at(-1) ?? section?.title ?? 'Epicenter');
	});
	const subtitle = $derived.by(() => {
		if (record && collection) return displayName(collection.name) + (title === record.id ? '' : ' / ' + record.id);
		if (entry) return [entry.address, entry.detail, entry.developer && 'Developer action'].filter(Boolean).join(' · ');
		if (view === 'files' && parts.length) return '~/' + parts.join('/');
		if (parts.length) return app?.description ?? collection?.description;
		switch (view) {
			case 'apps': return 'Open an app or browse the actions it provides.';
			case 'data': return 'Browse the collections shared by your apps.';
			case 'actions': return 'Choose an app to see what it can do.';
			case 'files': return 'Browse the folders and files in your home.';
		}
	});

	let open = $state(false);
	useKeyboard({ 'mod+k': () => { open = true; } });

	const favorites = new SvelteSet(readFavorites());
	const pinned = $derived(collections.filter(item => favorites.has(item.title)));
	function toggle(name: string) {
		if (favorites.has(name)) favorites.delete(name);
		else favorites.add(name);
		try {
			localStorage.setItem(favoritesKey, JSON.stringify([...favorites]));
		} catch {
			// Browsers can disable storage. The star still works in this tab.
		}
	}

	// Each directory keeps its filter while a record or action is open.
	const searches = new SvelteMap<string, string>();
	const searchKey = $derived(route.hash || '#/apps');
	const query = $derived(searches.get(searchKey) ?? '');
	function setQuery(value: string) {
		if (value) searches.set(searchKey, value);
		else searches.delete(searchKey);
	}
	const term = $derived(query.trim().toLowerCase());
	function match(...fields: (string | undefined)[]) {
		return !term || fields.join(' ').toLowerCase().includes(term);
	}
	const apps = $derived(directory.filter(item => match(item.title, item.app, item.description)));
	const groups = $derived(collections.filter(item => match(item.title, item.description)));
	const shown = $derived(entries.filter(item => match(item.name)));
	const searchingActions = $derived(view === 'actions' && !app && !!term);
	const choices = $derived(app || searchingActions
		? discover(catalogItems, app ? '> ' + app.name + '.' : '> ' + term)
		: []);
	const count = $derived(searchingActions ? choices.length : view === 'data' ? groups.length : view === 'files' ? shown.length : apps.length);
	const unit = $derived(searchingActions ? 'action' : view === 'data' ? 'collection' : view === 'files' ? 'item' : 'app');
</script>

<svelte:head><title>{title} · Epicenter</title></svelte:head>
<div class="app-window">
	<Sidebar label="Views" columnFrom={48}>
		{#snippet nav(close)}
			<a href="#/apps" class="flex items-center gap-3 px-3 pt-2 pb-6">
				<span class="app-mark"></span>
				<span class="text-base font-semibold tracking-tight">Epicenter</span>
			</a>
			<List variant="nav" label="Navigate">
				<Row onclick={() => { close(); open = true; }}>
					{#snippet start()}<Search size={16}/>{/snippet}
					Quick Open
					{#snippet corner()}<Shortcut keys="mod+k"/>{/snippet}
				</Row>
			</List>
			<div class="pt-5">
				<List variant="nav" label="Views">
					{#each views as item}
						{@const Icon = icons[item.title]}
						<Row href={item.id} current={item === section} value={item.id}>
							{#snippet start()}<Icon size={16}/>{/snippet}
							{item.title}
						</Row>
					{/each}
				</List>
			</div>
			{#if pinned.length}
				<div class="pt-5">
					<List variant="nav" label="Favorites">
						<ListLabel>Favorites</ListLabel>
						{#each pinned as item (item.id)}
							{@const icon = directory.find(app => app.app === item.title)?.icon}
							<Row href={item.id} current={collection?.name === item.title} value={item.id}>
								{#snippet start()}
									{#if icon}<img alt="" src={icon} class="size-4 rounded"/>{:else}<Table2 size={16}/>{/if}
								{/snippet}
								{displayName(item.title)}
							</Row>
						{/each}
					</List>
				</div>
			{/if}
		{/snippet}
		{#snippet foot()}
			{#if last}
				<Button class="w-full truncate" href={route.href('actions',last.app,last.action)}>{status} · {last.name}</Button>
			{/if}
		{/snippet}
		{#key route.hash}
			<main class="min-h-0 flex-1 overflow-auto">
				<header class="border-b px-5 pt-6 pb-5 sm:px-8">
					<div class="flex items-center gap-3">
						<SidebarButton/>
						{#if back}<IconButton href={back} label="Up"><ArrowLeft size={18}/></IconButton>{/if}
						<h1 class="min-w-0 flex-1 text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">{title}</h1>
						<IconButton class="md:hidden" label="Quick Open" onclick={() => open = true}><Search size={17}/></IconButton>
					</div>
					{#if subtitle}<p class="mt-2 text-sm text-muted-foreground wrap-anywhere">{subtitle}</p>{/if}
				</header>
				<div class="px-5 pt-5 pb-14 sm:px-8">
					{#if (view === 'files' || (section && !parts.length && home && !home.problem))}
						<div class="mb-5 flex items-center justify-between gap-4">
							<div class="max-w-80 flex-1">
								<Input type="search" aria-label={'Search ' + view} placeholder={'Search ' + view}
									bind:value={() => query, setQuery} />
							</div>
							<span class="type-meta">{count} {unit}{count === 1 ? '' : 's'}</span>
						</div>
					{/if}
					{#if view === 'files'}
						{#if parts[0] === 'data'}
							<State class="mb-3" kind="warning">Some files are exported copies. Use Data for records shared by this home.</State>
						{/if}
						{#if files.error}<State kind="failed">{files.error.message}</State>
						{:else if !files.data}<State kind="loading">Reading folder…</State>
						{:else}
							<List label="Files">
								{#each shown as item}
									<Row href={item.href}>
										{#snippet start()}{#if item.folder}<Folder size={18} />{:else}<FileText size={18} />{/if}{/snippet}
										{item.name}
									</Row>
								{:else}<State kind="empty">{term ? 'No matching files.' : 'This folder is empty.'}</State>{/each}
							</List>
						{/if}
					{:else if catalog.error}
						<State kind="failed">{catalog.error.message}</State>
						<Button onclick={() => catalog.refetch()}>Try again</Button>
					{:else if !home}
						<State kind="loading">Opening Epicenter…</State>
					{:else if home.problem}
						<State kind="failed">{home.problem}</State>
					{:else if view === 'actions' && parts.length >= 2}
						{#if app && action && parts.length === 2}
							{@const name = app.name + '.' + action.name}
							{@const here = last?.name === name}
							{@const options = home.presentation?.[name]}
							{@const identity = options?.shared ?? name}
							{@const needsCheck = unchecked.has(identity)}
							<div class="grid max-w-2xl grid-cols-1 gap-5">
								<Action app={app.name} {action} {options} disabled={call.isPending || needsCheck}
									run={body => runner.submit(app.name, action.name, body, call.mutate, options)} />
								{#if call.isPending && last && !here}
									<State kind="loading">Waiting for {last.name} to finish.</State>
								{/if}
								{#if here || needsCheck}
									<div class="grid gap-3" aria-live="polite">
										{#if here}
											<p class="group-label">Submitted at {new Date(call.submittedAt).toLocaleTimeString()}</p>
										{/if}
										{#if needsCheck}
											<State kind="warning" title={here ? status : 'Check the previous run'}>
												{#if here && call.error}
													<p>{call.error.message}</p>
													{#if call.error.next}<code>{call.error.next}</code>{/if}
												{/if}
												{#if options?.review === 'send'}
													Check the destination before sending again. A repeat could send a second copy.
												{:else}
													The action may have changed something. Check before running it again.
												{/if}
												{#snippet action()}
													<Button onclick={() => unchecked.delete(identity)}>I checked the outcome</Button>
												{/snippet}
											</State>
										{:else if call.isPending && last}
											<State kind="loading">Running {last.name}…</State>
											<div class="flex flex-wrap items-center gap-3">
												<Button onclick={() => last.controller.abort()}>Stop waiting</Button>
												{#if !last.readOnly}<span class="type-meta">The action may still finish.</span>{/if}
											</div>
											{#if update !== undefined}<pre>{JSON.stringify(update,null,2)}</pre>{/if}
										{:else if call.error}
											<State kind={call.error.name === 'Unreachable' ? 'warning' : 'failed'} title={status}>
												{call.error.message}
											</State>
											{#if call.error.next}<code>{call.error.next}</code>{/if}
										{:else if call.isSuccess}
											<p class="font-medium">{status}</p>
											<pre class="rounded-xl bg-card p-4 text-sm">{JSON.stringify(call.data,null,2)}</pre>
										{/if}
									</div>
								{/if}
							</div>
						{:else}<State kind="empty">Action unavailable.</State>{/if}
					{:else if view === 'actions' && parts.length && !app}
						<State kind="empty">App unavailable.</State>
					{:else if (view === 'apps' && !parts.length) || (view === 'actions' && !app && !searchingActions)}
						<List label={view === 'apps' ? 'Applications' : 'Actions by app'}>
							{#each apps as item (item.app)}
								{@const actions = route.href('actions',item.app)}
								{@const launch = view === 'apps' && item.group === 'Apps'}
								<Row href={launch ? item.id : actions} detail={item.description}>
									{#snippet start()}
										{#if item.icon}<img alt="" src={item.icon} class="size-8 rounded-lg"/>
										{:else}<Blocks size={22}/>{/if}
									{/snippet}
									{displayName(item.title)}
									{#snippet corner()}
										{#if launch}<span class="hidden items-center gap-1 sm:flex">Open <ArrowUpRight size={14}/></span>
										{:else}{item.actionCount} {item.actionCount === 1 ? 'action' : 'actions'}{/if}
									{/snippet}
									{#snippet end(props)}
										{#if launch}
											<IconButton {...props} label={'Browse actions for ' + item.title} href={actions}><SquareTerminal size={17}/></IconButton>
										{:else}<ChevronRight size={15}/>{/if}
									{/snippet}
								</Row>
							{:else}<State kind="empty">{term ? 'No matching apps.' : 'No apps yet.'}</State>{/each}
						</List>
					{:else if view === 'actions'}
						{@const developer = choices.filter(item => item.folded)}
						{#snippet actionList(items: Link[], label: string)}
							<List {label}>
								{#each items as item}
									<Row href={item.id} detail={item.detail ?? item.description} corner={item.address}>
										{#snippet start()}<SquareTerminal size={17}/>{/snippet}
										{item.title}
									</Row>
								{/each}
							</List>
						{/snippet}
						{#if !choices.length}
							<State kind="empty">{term ? 'No matching actions.' : 'This app has no actions.'}</State>
						{:else if choices.length > developer.length}
							{@render actionList(choices.filter(item => !item.folded), 'Actions')}
						{/if}
						{#if developer.length}
							<Disclosure summary={'Developer actions (' + developer.length + ')'}>
								{@render actionList(developer,'Developer actions')}
							</Disclosure>
						{/if}
					{:else if view !== 'data'}
						<State kind="empty">Page unavailable.</State>
					{:else if !parts.length}
						<List label="Collections">
							{#each groups as item (item.id)}
								{@const saved = favorites.has(item.title)}
								<Row href={item.id} detail={item.description}>
									{#snippet start()}<Table2 size={18}/>{/snippet}
									{displayName(item.title)}
									{#snippet end(props)}
										<IconButton {...props} label={(saved ? 'Remove from favorites' : 'Add to favorites') + ' · ' + item.title}
											aria-pressed={saved} onclick={() => toggle(item.title)}>
											<Star size={16} fill={saved ? 'currentColor' : 'none'}/>
										</IconButton>
									{/snippet}
								</Row>
							{:else}
								{#if term}<State kind="empty">No matching collections.</State>
								{:else}
									<State kind="empty" title="No collections shared yet">Pass the collections you want to browse as data in defineEpicenter.</State>
									<Button href="#/files/data">Browse data files</Button>
								{/if}
							{/each}
						</List>
					{:else if !collection}<State kind="empty">Collection unavailable.</State>
					{:else if records.error}<State kind="failed">{records.error.message}</State>
					{:else if !records.data}<State kind="loading">Reading {collection.name}…</State>
					{:else}
						<Records rows={records.data} {collection} selected={parts[1]} bind:search={() => query, setQuery} refresh={() => records.refetch()} />
					{/if}
				</div>
			</main>
		{/key}
	</Sidebar>
	{#if open}
		<Discovery links={[...context, ...catalogItems]} bind:open/>
	{/if}
</div>
