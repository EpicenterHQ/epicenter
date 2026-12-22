<script lang="ts">
	import {
		Button,
		IconButton,
		Input,
		List,
		ListLabel,
		route,
		Row,
		Shortcut,
		Sidebar,
		SidebarButton,
		State,
		useKeyboard,
	} from '@epicenter/ui';
	import {
		ArrowLeft,
		Blocks,
		ChevronRight,
		Database,
		FileText,
		Folder,
		LayoutGrid,
		Search,
		SquareTerminal,
		Star,
		Table2,
	} from '@lucide/svelte';
	import {
		createMutation,
		createQuery,
		MutationCache,
		QueryClient,
	} from '@tanstack/svelte-query';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';

	import Action from './Action.svelte';
	import ActionResult from './ActionResult.svelte';
	import {
		catalogLinks,
		discover,
		isApp,
		type Link,
		resolvePage,
		views,
	} from './discovery.js';
	import Discovery from './Discovery.svelte';
	import { execution, lastRun, Submission } from './execution.js';
	import {
		type Catalog,
		type Entry,
		filePath,
		read,
		type Rows,
	} from './model.js';
	import Records from './Records.svelte';

	const favoritesKey = 'epicenter.home.favoriteCollections';
	function readFavorites(): string[] {
		try {
			const names: unknown = JSON.parse(
				localStorage.getItem(favoritesKey) ?? '[]',
			);
			if (Array.isArray(names))
				return names.filter((name) => typeof name === 'string');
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
				if (request instanceof Submission && request.action.readOnly) return;
				return client.invalidateQueries();
			},
		}),
		defaultOptions: {
			queries: {
				retry: false,
				networkMode: 'always',
				refetchOnWindowFocus: false,
				gcTime: 0,
			},
			mutations: { networkMode: 'always', gcTime: 0 },
		},
	});
	const catalog = createQuery(
		() => ({
			queryKey: ['home'],
			staleTime: 'static',
			queryFn: ({ signal }) => read<Catalog>('catalog.json', signal),
		}),
		() => client,
	);
	const home = $derived(catalog.data);
	const catalogItems = $derived(home ? catalogLinks(home) : []);
	const apps = $derived(catalogItems.filter(isApp));
	const collections = $derived(
		catalogItems.filter((item) => item.group === 'Collections'),
	);
	const [view = 'apps', ...parts] = $derived(route.segments);
	// Old bookmarks to the directory now open Apps. Nested links stay valid.
	$effect(() => {
		if (view === 'actions' && !parts.length) location.replace('#/apps');
	});
	const page = $derived(resolvePage(catalogItems, view, parts));
	const { action, scope, collection, selected } = $derived(page);
	const folder = $derived(page.directory === 'files' ? filePath(parts) : '');
	const files = createQuery(
		() => ({
			queryKey: ['files', folder],
			enabled: page.directory === 'files',
			queryFn: ({ signal }) =>
				read<Entry[]>('folders/' + (folder ? folder + '/' : ''), signal),
		}),
		() => client,
	);
	const records = createQuery(
		() => ({
			queryKey: ['data', collection?.name],
			enabled: !!collection,
			queryFn: ({ signal }) => read<Rows>('data/' + collection!.name, signal),
		}),
		() => client,
	);
	const back = $derived(
		view === 'actions' && parts.length === 1
			? '#/apps'
			: parts.length
				? route.href(view, ...parts.slice(0, -1))
				: undefined,
	);
	const section = $derived(
		views.find(
			(item) => item.id === (view === 'actions' ? '#/apps' : '#/' + view),
		),
	);
	const icons = { Apps: LayoutGrid, Data: Database, Files: Folder };
	const entries = $derived(
		(files.data ?? []).map((entry) => ({
			...entry,
			href: entryHref(entry),
		})),
	);
	const context = $derived.by((): Link[] => {
		if (page.directory === 'files')
			return entries.map((f) => ({
				id: f.href,
				title: f.name,
				group: 'Files',
			}));
		if (collection)
			return (records.data ?? []).flatMap((r) =>
				r.error
					? []
					: [
							{
								id: route.href('data', collection.name, r.data.id),
								title: recordTitle(r.data),
								group: 'Records',
							},
						],
			);
		return [];
	});

	function entryHref(entry: Entry) {
		const path = [...parts, entry.name];
		return entry.folder
			? route.href('files', ...path)
			: '/files/' + filePath(path);
	}
	function recordTitle(row: { id: string; body: string }) {
		return (
			('title' in row && typeof row.title === 'string' && row.title) ||
			row.body.slice(0, 80).split('\n')[0] ||
			row.id
		);
	}

	let progress = $state.raw<unknown>();
	const runner = execution(client, (value) => {
		progress = value;
	});
	const call = createMutation(
		() => runner.options,
		() => client,
	);
	const last = $derived(lastRun(call, progress));

	const record = $derived(
		selected !== undefined
			? records.data?.find((row) => row.data?.id === selected)?.data
			: undefined,
	);
	const title = $derived.by(() => {
		if (record) {
			return 'title' in record &&
				typeof record.title === 'string' &&
				record.title
				? record.title
				: record.id;
		}
		if (action) return displayName(action.app) + ' · ' + action.title;
		if (page.directory === 'files' && parts.length) return parts.at(-1);
		if (scope) return displayName(scope.title);
		return displayName(parts.at(-1) ?? section?.title ?? 'Epicenter');
	});
	const subtitle = $derived.by(() => {
		if (record && collection)
			return (
				displayName(collection.name) +
				(title === record.id ? '' : ' / ' + record.id)
			);
		if (action)
			return [action.address, action.detail].filter(Boolean).join(' · ');
		if (page.directory === 'files' && parts.length)
			return '~/' + parts.join('/');
		if (parts.length) return scope?.description ?? collection?.description;
		switch (view) {
			case 'apps':
				return 'Open an app or browse the actions it provides.';
			case 'data':
				return 'Browse the collections shared by your apps.';
			case 'files':
				return 'Browse the folders and files in your home.';
		}
	});

	let open = $state(false);
	useKeyboard({
		'mod+k': () => {
			open = true;
		},
	});

	const favorites = new SvelteSet(readFavorites());
	const pinned = $derived(
		collections.filter((item) => favorites.has(item.title)),
	);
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
	const listing = $derived.by(() => {
		switch (page.directory) {
			case 'files':
				return {
					unit: 'item' as const,
					items: entries.filter((item) => match(item.name)),
				};
			case 'data':
				return {
					unit: 'collection' as const,
					items: collections.filter((item) =>
						match(item.title, item.description),
					),
				};
			case 'actions':
				return {
					unit: 'action' as const,
					items: discover(catalogItems, query, page.scope),
				};
			case 'apps':
				return {
					unit: 'app' as const,
					items: apps.filter((item) =>
						match(item.title, item.app, item.description),
					),
				};
		}
	});
</script>

<svelte:head><title>{title} · Epicenter</title></svelte:head>
<div class="app-window">
	<Sidebar label="Views" columnFrom={48}>
		{#snippet nav(close)}
			<a href="#/apps" class="flex items-center gap-3 px-3 pt-2 pb-6">
				<span class="app-mark"></span>
				<span class="text-base font-semibold tracking-tight">Epicenter</span>
			</a>
			<List variant="menu" label="Navigate">
				<Row
					onclick={() => {
						close();
						open = true;
					}}
				>
					{#snippet start()}<Search size={16} />{/snippet}
					Quick Open
					{#snippet corner()}<Shortcut keys="mod+k" />{/snippet}
				</Row>
			</List>
			<div class="pt-5">
				<List variant="menu" label="Views">
					{#each views as item}
						{@const Icon = icons[item.title]}
						<Row href={item.id} current={item === section} value={item.id}>
							{#snippet start()}<Icon size={16} />{/snippet}
							{item.title}
						</Row>
					{/each}
				</List>
			</div>
			{#if pinned.length}
				<div class="pt-5">
					<List variant="menu" label="Favorites">
						<ListLabel>Favorites</ListLabel>
						{#each pinned as item (item.id)}
							{@const icon = apps.find((app) => app.app === item.title)?.icon}
							<Row
								href={item.id}
								current={collection?.name === item.title}
								value={item.id}
							>
								{#snippet start()}
									{#if icon}<img
											alt=""
											src={icon}
											class="size-4 rounded"
										/>{:else}<Table2 size={16} />{/if}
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
				<List variant="menu" label="Last run">
					<Row href={last.action.id}>
						<span class="wrap-anywhere whitespace-normal">{last.title}</span>
						{#snippet detail()}<span class="wrap-anywhere whitespace-normal"
								>{last.action.address}</span
							>{/snippet}
					</Row>
				</List>
			{/if}
		{/snippet}
		{#key route.hash}
			<main class="min-h-0 flex-1 overflow-auto">
				<header class="border-b px-5 pt-6 pb-5 sm:px-8">
					<div class="flex items-center gap-3">
						<SidebarButton />
						{#if back}<IconButton href={back} label="Up"
								><ArrowLeft size={18} /></IconButton
							>{/if}
						<h1
							class="min-w-0 flex-1 text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl"
						>
							{title}
						</h1>
						{#if page.directory === 'apps'}<Button
								variant="outline"
								href="/apps/">Launcher</Button
							>{/if}
						<IconButton
							class="md:hidden"
							label="Quick Open"
							onclick={() => (open = true)}><Search size={17} /></IconButton
						>
					</div>
					{#if subtitle}<p
							class="text-muted-foreground mt-2 text-sm wrap-anywhere"
						>
							{subtitle}
						</p>{/if}
				</header>
				<div class="px-5 pt-5 pb-14 sm:px-8">
					{#if listing && (page.directory === 'files' || (home && !home.problem))}
						{@const count = listing.items.length}
						{@const label = scope
							? 'Search ' + displayName(scope.title) + ' actions'
							: 'Search ' + view}
						<div class="mb-5 flex items-center justify-between gap-4">
							<div class="max-w-80 flex-1">
								<Input
									type="search"
									aria-label={label}
									placeholder={label}
									bind:value={() => query, setQuery}
								/>
							</div>
							<span class="type-meta"
								>{count} {listing.unit}{count === 1 ? '' : 's'}</span
							>
						</div>
					{/if}
					{#if listing?.unit === 'item'}
						{#if parts[0] === 'data'}
							<State class="mb-3" kind="warning"
								>Some files are exported copies. Use Data for records shared by
								this home.</State
							>
						{/if}
						{#if files.error}<State kind="failed">{files.error.message}</State>
						{:else if !files.data}<State kind="loading">Reading folder…</State>
						{:else}
							<List label="Files">
								{#each listing.items as item}
									<Row href={item.href}>
										{#snippet start()}{#if item.folder}<Folder
													size={18}
												/>{:else}<FileText size={18} />{/if}{/snippet}
										{item.name}
									</Row>
								{:else}<State kind="empty"
										>{term
											? 'No matching files.'
											: 'This folder is empty.'}</State
									>{/each}
							</List>
						{/if}
					{:else if catalog.error}
						<State kind="failed">{catalog.error.message}</State>
						<Button variant="outline" onclick={() => catalog.refetch()}
							>Try again</Button
						>
					{:else if !home}
						<State kind="loading">Opening Epicenter…</State>
					{:else if home.problem}
						<State kind="failed">{home.problem}</State>
					{:else if page.problem}
						<State kind="empty">{page.problem}</State>
					{:else if action}
						{@const acknowledge = runner.reminder(action.identity)}
						<div class="grid max-w-2xl grid-cols-1 gap-5">
							<Action
								{action}
								disabled={last?.status === 'pending' || !!acknowledge}
								run={(body) => runner.submit(action, body, call.mutate)}
							/>
							<ActionResult address={action.address} {last} {acknowledge} />
						</div>
					{:else if listing?.unit === 'app'}
						<List label="Applications">
							{#each listing.items as item (item.app)}
								<Row href={item.id} detail={item.description}>
									{#snippet start()}
										{#if item.icon}<img
												alt=""
												src={item.icon}
												class="size-8 rounded-lg"
											/>
										{:else}<Blocks size={22} />{/if}
									{/snippet}
									{displayName(item.title)}
									{#snippet end(props)}
										{#if item.group === 'Apps'}
											<IconButton
												{...props}
												label={'Browse actions for ' + item.title}
												href={route.href('actions', item.app)}
												><SquareTerminal size={17} /></IconButton
											>
										{:else}<ChevronRight size={15} />{/if}
									{/snippet}
								</Row>
							{:else}<State kind="empty"
									>{term ? 'No matching apps.' : 'No apps yet.'}</State
								>{/each}
						</List>
					{:else if listing?.unit === 'action'}
						{#if listing.items.length}
							<List label="Actions">
								{#each listing.items as item (item.id)}
									<Row
										href={item.id}
										detail={item.detail ?? item.description}
										corner={item.address}
									>
										{#snippet start()}<SquareTerminal size={17} />{/snippet}
										<span class="wrap-anywhere whitespace-normal"
											>{item.title}</span
										>
									</Row>
								{/each}
							</List>
						{:else}
							<State kind="empty"
								>{term
									? 'No matching actions.'
									: 'This app has no actions.'}</State
							>
						{/if}
					{:else if listing?.unit === 'collection'}
						<List label="Collections">
							{#each listing.items as item (item.id)}
								{@const saved = favorites.has(item.title)}
								<Row href={item.id} detail={item.description}>
									{#snippet start()}<Table2 size={18} />{/snippet}
									{displayName(item.title)}
									{#snippet end(props)}
										<IconButton
											{...props}
											label={(saved
												? 'Remove from favorites'
												: 'Add to favorites') +
												' · ' +
												item.title}
											aria-pressed={saved}
											onclick={() => toggle(item.title)}
										>
											<Star size={16} fill={saved ? 'currentColor' : 'none'} />
										</IconButton>
									{/snippet}
								</Row>
							{:else}
								{#if term}<State kind="empty">No matching collections.</State>
								{:else}
									<State kind="empty" title="No collections shared yet"
										>Pass the collections you want to browse as data in
										defineEpicenter.</State
									>
									<Button variant="outline" href="#/files/data"
										>Browse data files</Button
									>
								{/if}
							{/each}
						</List>
					{:else if collection}
						{#if records.error}<State kind="failed"
								>{records.error.message}</State
							>
						{:else if !records.data}<State kind="loading"
								>Reading {collection.name}…</State
							>
						{:else if selected !== undefined && !record}<State kind="empty"
								>This record is unavailable.</State
							>
						{:else}
							<Records
								rows={records.data}
								{collection}
								current={record}
								bind:search={() => query, setQuery}
								refresh={() => records.refetch()}
							/>
						{/if}
					{/if}
				</div>
			</main>
		{/key}
	</Sidebar>
	{#if open}
		<Discovery links={[...context, ...catalogItems]} bind:open />
	{/if}
</div>
