<script lang="ts">
	import { Button, Head, List, Palette, Row, Shortcut, Sidebar, SidebarButton, State, route, useKeyboard } from '@epicenter/ui';
	import { QueryClient, createQuery, createMutation } from '@tanstack/svelte-query';
	import { Blocks, Database, Folder, FolderOpen, FileText, Search, SquareTerminal } from '@lucide/svelte';
	import { actionPath, postAction } from '../src/call.js';
	import Action from './Action.svelte';
	import ActionList from "./ActionList.svelte";
	import Records from "./Records.svelte";
	import { filePath, read, type Catalog, type Entry, type Rows } from './model.js';

	const views = [
		{ name: 'Apps', key: 'apps', icon: Blocks },
		{ name: 'Data', key: 'data', icon: Database },
		{ name: 'Actions', key: 'actions', icon: SquareTerminal },
		{ name: 'Files', key: 'files', icon: FolderOpen },
	];
	const client = new QueryClient({ defaultOptions: {
		queries: { retry: false, networkMode: 'always', refetchOnWindowFocus: false, gcTime: 0 },
		mutations: { retry: false, networkMode: 'always', gcTime: 0 },
	} });
	const catalog = createQuery(() => ({
		queryKey: ['home'], queryFn: ({ signal }) => read<Catalog>('catalog.json', signal),
	}), () => client);
	const home = $derived(catalog.data);
	const view = $derived(views.find(v => v.key === route.segments[0]) ?? views[0]!);
	const parts = $derived(route.segments.slice(1));
	const app = $derived(home?.apps.find(a => a.name === parts[0]));
	const action = $derived(app?.actions.find(a => a.name === parts[1]));
	const collection = $derived(home?.collections.find(c => c.name === parts[0]));
	const folder = $derived(view.key === 'files' ? filePath(parts) : '');
	const files = createQuery(() => ({
		queryKey: ['files',folder], enabled: view.key === 'files',
		queryFn: ({ signal }) => read<Entry[]>('folders/' + (folder ? folder + '/' : ''),signal),
	}), () => client);
	const records = createQuery(() => ({
		queryKey: ['data',collection?.name], enabled: view.key === 'data' && !!collection,
		queryFn: ({ signal }) => read<Rows>('data/' + collection!.name,signal),
	}), () => client);
	const back = $derived(parts.length ? route.href(view.key, ...parts.slice(0,-1)) : undefined);
	const title = $derived(parts.at(-1) ?? view.name);
	const apps = $derived((home?.apps ?? []).map(a => {
		const tile = home?.tiles.find(t => t.app === a.name);
		return { ...a, tile, label: tile?.name ?? a.name, href: tile ? '/apps/' + a.name + '/' : route.href('actions',a.name) };
	}));

	let open = $state(false);
	useKeyboard({ 'mod+k': () => { open = true; } });
	function destination(title: string, href: string, group: string) {
		return { id: href, href, title, group, searchText: group + ' ' + title };
	}
	const destinations = $derived([
		...views.map(v => destination(v.name,route.href(v.key),'View')),
		...apps.map(a => destination(a.label,a.href,'App')),
		...(home?.collections ?? []).map(c => destination(c.name,route.href('data',c.name),'Data')),
		...(view.key === 'files' ? (files.data ?? []).map(f => destination(f.name,entryHref(f),'Files')) : []),
		...(view.key === 'data' && collection ? (records.data ?? []).flatMap(r => r.error ? [] :
			[destination(recordTitle(r.data),route.href('data',collection.name,r.data.id),collection.name)]) : []),
	]);
	const commands = $derived(apps.flatMap(a => a.actions.map(item => ({
		id: a.name + '.' + item.name, label: a.name + '.' + item.name, navigation: true,
		run: () => route.go(route.href('actions',a.name,item.name)),
	}))));
	function entryHref(entry: Entry) {
		const path = [...parts,entry.name];
		return entry.folder ? route.href('files',...path) : '/files/' + filePath(path);
	}
	function recordTitle(row: { id: string; body: string }) {
		return ('title' in row && typeof row.title === 'string' && row.title) || row.body.slice(0,80).split('\n')[0] || row.id;
	}

	let update = $state.raw<unknown>();
	const call = createMutation(() => ({
		mutationFn: ({app,action,body,controller}: {app: string; action: string; body: string | FormData; controller: AbortController}) =>
			postAction(actionPath(app,action), body, { signal: controller.signal, onUpdate: value => { update = value; } }),
		onSettled: () => { void client.invalidateQueries({ queryKey: ['data'] }); },
	}), () => client);
	function run(body: string | FormData) {
		if (!app || !action || call.isPending) return;
		update = undefined;
		call.mutate({app:app.name,action:action.name,body,controller:new AbortController()});
	}
	const last = $derived(call.variables);
	const here = $derived(view.key === 'actions' && last && last.app === app?.name && last.action === action?.name);
</script>

<svelte:head><title>{title} · Epicenter</title></svelte:head>
<div class="app-window">
	<Sidebar label="Views" columnFrom={48}>
		{#snippet nav()}
			<div class="app-name mb-5 mt-2 flex items-center gap-2 px-2"><span class="app-mark"></span>Epicenter</div>
			<List variant="nav" label="Explore">
				{#each views as v}
					<Row href={route.href(v.key)} current={view === v}>
						{#snippet start()}<v.icon size={17} />{/snippet}
						{v.name}
					</Row>
				{/each}
			</List>
			{#if home?.collections.length}
				<p class="group-label mt-6 px-2 mb-1">Collections</p>
				<List variant="nav" label="Collections">
					{#each home.collections as c}
						<Row href={route.href('data',c.name)} current={view.key === 'data' && c === collection}>{c.name}</Row>
					{/each}
				</List>
			{/if}
		{/snippet}
		{#snippet foot()}<p class="type-meta truncate px-2">{location.host}</p>{/snippet}
		{#key route.hash}
		<main class="flex-1 min-h-0 overflow-auto">
				<Head {title} {back} backLabel={view.name}>
					{#snippet start()}<SidebarButton />{/snippet}
					{#snippet end()}
						<Button onclick={() => {open = true;}}><Search size={16} /> Quick Open <span class="hidden sm:inline"><Shortcut keys="mod+k" /></span></Button>
					{/snippet}
				</Head>
				<div class="mx-auto max-w-4xl px-4 pt-5 pb-20 sm:px-8 sm:pt-8">
					{#if last && !here}
						<Button class="mb-4" href={route.href('actions',last.app,last.action)}>
							{call.isPending ? 'Running' : 'Last call'} · {last.app}.{last.action}
						</Button>
					{/if}
					{#if call.isPending && last}
						<div class="mb-4 flex flex-wrap items-center gap-3">
							<Button onclick={() => last?.controller.abort()}>Stop waiting</Button>
							<span class="type-meta">The action may still finish.</span>
						</div>
					{/if}
					{#if catalog.error}
						<State kind="failed">{catalog.error.message}</State>
						<Button onclick={() => catalog.refetch()}>Try again</Button>
					{:else if !home}
						<State kind="loading">Opening Epicenter…</State>
					{:else if view.key === 'files'}
						<p class="type-meta mb-3 break-all">~/{parts.join('/')}</p>
						{#if parts[0] === 'data'}
							<State class="mb-3" kind="warning">Some files are exported copies. Use Data for records shared by this home.</State>
						{/if}
						{#if files.error}<State kind="failed">{files.error.message}</State>
						{:else if !files.data}<State kind="loading">Reading folder…</State>
						{:else}
							<List variant="grouped" label="Files">
								{#each files.data as item}
									<Row href={entryHref(item)}>
										{#snippet start()}{#if item.folder}<Folder size={18} />{:else}<FileText size={18} />{/if}{/snippet}
										{item.name}
									</Row>
								{:else}<State kind="empty">This folder is empty.</State>{/each}
							</List>
						{/if}
					{:else if home.problem}
						<State kind="failed" title="Couldn’t load epicenter.ts">{home.problem}</State>
					{:else if view.key === 'apps'}
						<List variant="grouped" label="Your apps">
							{#each apps as a}
								<Row href={a.href} detail={a.description}>
									{#snippet start()}
										{#if a.tile?.icon}<img class="size-10 rounded-xl" alt="" src={a.tile.icon} />
										{:else}<span class="grid size-10 place-items-center rounded-xl bg-secondary text-primary font-semibold">{a.label.slice(0,1).toUpperCase()}</span>{/if}
									{/snippet}
									{a.label}
									{#snippet end(props)}
										{#if a.tile}<Button {...props} href={route.href('actions',a.name)}>Actions</Button>
										{:else}<span class="type-meta px-3">{a.actions.length} {a.actions.length === 1 ? "action" : "actions"}</span>{/if}
									{/snippet}
								</Row>
							{:else}<State kind="empty">No apps in epicenter.ts yet.</State>{/each}
						</List>
					{:else if view.key === 'actions'}
						{#if app && action}
							<div class="mx-auto max-w-xl">
								<p class="group-label">{app.name}</p>
								<Action app={app.name} {action} pending={call.isPending} {run} />
								{#if here}
									<div class="mt-5 grid gap-3" aria-live="polite">
										{#if call.isPending}
											<State kind="loading">Running {action.name}…</State>
											{#if update !== undefined}<pre>{JSON.stringify(update,null,2)}</pre>{/if}
										{:else if call.error}<State kind="failed">{call.error.message}</State>
										{:else if call.data?.error}
											<State kind="failed" title={call.data.error.name}>{call.data.error.message}</State>
										{:else if call.data}
											<p class="group-label">Last result</p><pre class="rounded-xl bg-card p-4 text-sm">{JSON.stringify(call.data.data,null,2)}</pre>
										{/if}
									</div>
								{/if}
							</div>
						{:else if app && parts.length === 1}
							<List label="Actions" variant="grouped">
								{#each app.actions as item}
									<Row href={route.href('actions',app.name,item.name)} detail={item.description}>{item.name}</Row>
								{:else}<State kind="empty">This app has no actions.</State>{/each}
							</List>
						{:else if !parts.length}
							<ActionList {apps} />
						{:else}<State kind="empty">Action unavailable.</State>{/if}
					{:else if !parts.length}
						<List label="Collections" variant="grouped">
							{#each home.collections as c}
								<Row href={route.href('data',c.name)} detail={c.description}>{c.name}</Row>
							{:else}
								<State kind="empty" title="No collections shared yet">Pass the collections you want to browse as data in defineEpicenter.</State>
								<Button href="#/files/data">Browse data files</Button>
							{/each}
						</List>
					{:else if !collection}<State kind="empty">Collection unavailable.</State>
					{:else if records.error}<State kind="failed">{records.error.message}</State>
					{:else if !records.data}<State kind="loading">Reading {collection.name}…</State>
					{:else}
						<Records rows={records.data} {collection} selected={parts[1]} refresh={() => records.refetch()} />
					{/if}
				</div>
		</main>
		{/key}
	</Sidebar>
</div>
<Palette bind:open label="Quick Open" group="Open" shortcut="mod+k" scope={route.hash}
	{destinations} {commands} onselect={item => { location.href = item.href; }}>
	{#snippet corner(item)}{item.group}{/snippet}
</Palette>
