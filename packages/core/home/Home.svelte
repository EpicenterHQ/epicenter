<script lang="ts">
	import { Button, Disclosure, Head, List, Panes, Row, State, route } from '@epicenter/ui';
	import { MutationCache, QueryClient, createQuery, createMutation } from '@tanstack/svelte-query';
	import { Blocks, Database, Folder, FileText, SquareTerminal } from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { execution, failureTitle, Submission } from './execution.js';
	import Action from './Action.svelte';
	import Discovery from './Discovery.svelte';
	import { catalogLinks, discover, type AppLink, type Link, views } from './discovery.js';
	import Records from './Records.svelte';
	import { filePath, read, type Catalog, type Entry, type Rows } from './model.js';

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
	const title = $derived((view === 'actions' ? parts.join('.') : parts.at(-1)) || section?.title || 'Epicenter');
	const icons = { Apps: Blocks, Data: Database, Actions: SquareTerminal, Files: Folder };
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

	// Results and the open page share a phone screen. Showing Results
	// leaves the current page mounted until its address changes.
	let detail = $derived(!route.segments.length || section !== undefined);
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
</script>

<svelte:head><title>{title} · Epicenter</title></svelte:head>
<div class="app-window">
	<header class="flex items-center gap-4 border-b bg-background px-3 py-2 sm:px-5">
		<h1 class="app-name hidden items-center gap-2 sm:flex"><span class="app-mark"></span>Epicenter</h1>
		<nav aria-label="Views" class="grid flex-1 grid-cols-4 gap-1 sm:ml-4 sm:flex sm:gap-2">
			{#each views as item}
				{@const Icon = icons[item.title]}
				<Button href={item.id} variant={section === item ? 'primary' : 'plain'} class="px-1 sm:px-4"
					aria-current={section === item ? 'page' : undefined} onclick={() => detail = true}>
					<Icon class="hidden sm:block" />{item.title}
				</Button>
			{/each}
		</nav>
	</header>
	<Panes open={detail}>
		{#snippet side()}
			{#if catalog.error}
				<State kind="failed">{catalog.error.message}</State>
				<Button onclick={() => catalog.refetch()}>Try again</Button>
				<Button href="#/files" onclick={() => detail = true}>Files</Button>
			{:else if !home}
				<State kind="loading">Opening Epicenter…</State>
			{:else}
				<Discovery links={[...context, ...catalogItems]} bind:detail>
					{#if last}
						<Button class="max-w-full truncate" href={route.href('actions',last.app,last.action)} onclick={() => detail = true}>
							{status} · {last.name}
						</Button>
					{/if}
				</Discovery>
				{#if home.problem}<State kind="failed" title="Couldn’t load epicenter.ts">{home.problem}</State>{/if}
			{/if}
		{/snippet}
		{#key route.hash}
			<main class="h-full overflow-y-auto">
				<Head {title} back={() => detail = false} backLabel="Quick Open">
					{#snippet end()}
						{#if back}<Button href={back}>Up</Button>{/if}
					{/snippet}
				</Head>
				<div class="mx-auto max-w-4xl px-4 pt-5 pb-20 sm:px-8 sm:pt-8">
					{#if view === 'files'}
						<p class="type-meta mb-3 break-all">~/{parts.join('/')}</p>
						{#if parts[0] === 'data'}
							<State class="mb-3" kind="warning">Some files are exported copies. Use Data for records shared by this home.</State>
						{/if}
						{#if files.error}<State kind="failed">{files.error.message}</State>
						{:else if !files.data}<State kind="loading">Reading folder…</State>
						{:else}
							<List variant="grouped" label="Files">
								{#each entries as item}
									<Row href={item.href}>
										{#snippet start()}{#if item.folder}<Folder size={18} />{:else}<FileText size={18} />{/if}{/snippet}
										{item.name}
									</Row>
								{:else}<State kind="empty">This folder is empty.</State>{/each}
							</List>
						{/if}
					{:else if catalog.error}
						<State kind="failed">{catalog.error.message}</State>
					{:else if !home}
						<State kind="loading">Opening Epicenter…</State>
					{:else if home.problem}
						<State kind="failed">{home.problem}</State>
					{:else if view === 'actions' && parts.length >= 2}
						{#if app && action && parts.length === 2}
							{@const name = app.name + '.' + action.name}
							{@const here = last?.name === name}
							{@const entry = catalogItems.find(item => item.address === name)}
							{@const options = home.presentation?.[name]}
							{@const identity = options?.shared ?? name}
							{@const needsCheck = unchecked.has(identity)}
							<div class="mx-auto grid max-w-xl grid-cols-1 gap-5">
								{#if entry}
									<div>
										<h1 class="type-heading">{entry.title}</h1>
										{#if entry.detail}<p class="type-meta">{entry.detail}</p>{/if}
										{#if entry.developer}<p class="type-meta">Developer action</p>{/if}
									</div>
								{/if}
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
					{:else if view === 'apps' && !parts.length}
						<div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
							{#each directory as item}
								{@const count = item.actionCount}
								<article class="grid min-w-0 content-between gap-5 rounded-2xl border bg-card p-5">
									<div>
										<a class="flex items-center gap-3 font-semibold [overflow-wrap:anywhere] hover:underline" href={item.id}>
											{#if item.icon}<img alt="" src={item.icon} class="size-10 rounded-xl" />
											{:else}<span class="grid size-10 place-items-center rounded-xl bg-secondary"><Blocks size={21}/></span>{/if}
											{item.title}
										</a>
										<p class="mt-3 text-sm [overflow-wrap:anywhere]">{item.description}</p>
									</div>
									<div class="flex flex-wrap items-center gap-2">
										{#if item.group === 'Apps'}<Button href={item.id} aria-label="Open {item.title}">Open</Button>{/if}
										<Button variant="plain" href={route.href('actions',item.app)} aria-label="Browse actions for {item.title}">
											<SquareTerminal />{count} {count === 1 ? 'action' : 'actions'}
										</Button>
									</div>
								</article>
							{:else}
								<State kind="empty" title="No apps yet">Add an app to epicenter.ts to see it here.</State>
							{/each}
						</div>
					{:else if view === 'actions'}
						{#if app}
							<p class="mb-5 text-sm">{app.description}</p>
							{@const choices = discover(catalogItems, '> ' + app.name + '.')}
							{@const developer = choices.filter(item => item.folded)}
							{#snippet actions(items: Link[], label: string)}
								<List variant="grouped" {label}>
									{#each items as item}
										<Row href={item.id} detail={item.detail ?? item.description}>{item.title}</Row>
									{/each}
								</List>
							{/snippet}
							{#if !choices.length}
								<State kind="empty">This app has no actions.</State>
							{:else if choices.length > developer.length}
								{@render actions(choices.filter(item => !item.folded), 'Actions in ' + app.name)}
							{/if}
							{#if developer.length}
								<Disclosure summary="Developer actions ({developer.length})">
									{@render actions(developer, 'Developer actions')}
								</Disclosure>
							{/if}
						{:else}
							<List variant="grouped" label="Actions by app">
								{#each home.apps as item}
									<Row href={route.href('actions',item.name)} detail={item.description} corner={String(item.actions.length)}>{item.name}</Row>
								{:else}<State kind="empty">No apps yet.</State>{/each}
							</List>
						{/if}
					{:else if view !== 'data'}
						<State kind="empty">Page unavailable.</State>
					{:else if !parts.length}
						<List label="Collections" variant="grouped">
							{#each collections as c}
								<Row href={c.id} detail={c.description}>{c.title}</Row>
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
	</Panes>
</div>
