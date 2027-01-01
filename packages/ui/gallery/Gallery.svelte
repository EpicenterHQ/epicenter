<script lang="ts">
	import {
		Button,
		Card,
		IconButton,
		InputGroup,
		SimpleSelect,
	} from '@epicenter/ui';
	import {
		ArrowUpRight,
		Layers,
		Moon,
		RotateCcw,
		Search,
		Sun,
	} from '@lucide/svelte';
	import type { Component } from 'svelte';

	import Surfaces from './Surfaces.svelte';
	let hash = $state(location.hash);
	const [hashPath, hashQuery] = $derived(hash.split('?'));
	const screens = import.meta.glob<Component>('./examples/*.svelte', {
		eager: true,
		import: 'default',
	});
	const sources = import.meta.glob<string>('./examples/*.svelte', {
		eager: true,
		query: '?raw',
		import: 'default',
	});
	const docs = __DOCS__;
	const examples = __EXAMPLES__;
	const names = Object.keys(docs).sort();
	const blocks =
		'Bar ConfirmDialog ExpandableSection Feed Gist Head KeyboardGuide List ListHeader ListLabel Message Nav Page Palette Panes Post Reply Row Section Sidebar SidebarButton State Thread'.split(
			' ',
		);
	const groups = [
		{ name: 'Start here', items: ['Overview', 'Foundations', 'Installation'] },
		{ name: 'Components', items: names.filter((n) => !blocks.includes(n)) },
		{ name: 'Blocks', items: names.filter((n) => blocks.includes(n)) },
		{ name: 'Examples', items: examples.map((e) => e.name).sort() },
	];
	const upstream =
		'Avatar Badge Button ButtonGroup Card Checkbox Dialog DropdownMenu Field Input InputGroup Label Popover Progress RadioGroup Select Separator Switch Table Tabs Textarea ToggleGroup Tooltip'.split(
			' ',
		);
	const pages = groups.flatMap((g) => g.items);
	let dark = $state(matchMedia('(prefers-color-scheme: dark)').matches);
	let query = $state('');
	let reset = $state(0);
	let copied = $state('');
	const name = $derived(
		pages.find((n) => n === hashPath?.split('/')[1]) ?? 'Overview',
	);
	const doc = $derived(docs[name]);
	const related = $derived(examples.filter((e) => e.parts.includes(name)));
	const selected = $derived(
		related.find(
			(e) => e.name === new URLSearchParams(hashQuery).get('example'),
		) ??
			related[0] ??
			examples.find((e) => e.name === name) ??
			examples.find((e) => e.name === 'Tasks')!,
	);
	const path = $derived('./examples/' + selected.name + '.svelte');
	const Demo = $derived(screens[path]!);
	const code = $derived(sources[path]!);
	const group = $derived(groups.find((g) => g.items.includes(name))!);
	const matches = $derived(
		groups.map((g) => ({
			...g,
			items: g.items.filter((n) =>
				n.toLowerCase().includes(query.trim().toLowerCase()),
			),
		})),
	);
	const root = 'https://github.com/EpicenterHQ/epicenter/tree/main/packages/ui';
	$effect(() => {
		document.documentElement.classList.toggle('dark', dark);
	});
	$effect(() => {
		document.title = name + ' · Epicenter UI';
		window.scrollTo(0, 0);
	});
	$effect(() => {
		if (code) copied = '';
	});
	async function copy() {
		try {
			await navigator.clipboard.writeText(code);
			copied = 'Copied';
		} catch {
			const block = document.querySelector('pre code');
			if (block) window.getSelection()?.selectAllChildren(block);
			copied = 'Selected';
		}
	}
</script>

<svelte:window onhashchange={() => (hash = location.hash)} />

<header class="border-b">
	<div class="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-8">
		<a
			class="flex items-center gap-2 font-semibold tracking-tight"
			href="#/Overview"><Layers size={21} />Epicenter UI</a
		>
		<span class="type-meta hidden font-mono sm:block">v{__VERSION__}</span>
		<a class="ms-auto flex items-center gap-1 text-sm" href={root}
			>GitHub <ArrowUpRight size={15} /></a
		>
		<IconButton
			command={{
				label: dark ? 'Use light mode' : 'Use dark mode',
				run: () => (dark = !dark),
			}}
			>{#if dark}<Sun />{:else}<Moon />{/if}</IconButton
		>
	</div>
</header>
<div
	class="mx-auto grid max-w-6xl gap-5 px-4 pt-5 pb-16 sm:px-8 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-12 md:pt-9"
>
	<nav
		class="sticky top-4 hidden max-h-[calc(100dvh-2rem)] self-start overflow-y-auto p-1 md:block"
		aria-label="Documentation"
	>
		<InputGroup.Root
			><InputGroup.Input
				type="search"
				placeholder="Find a page"
				aria-label="Find a page"
				bind:value={query}
			/><InputGroup.Addon><Search aria-hidden="true" /></InputGroup.Addon
			></InputGroup.Root
		>
		{#each matches as g}
			{#if g.items.length}
				<h2 class="mt-6 mb-2 text-xs font-semibold">{g.name}</h2>
				{#each g.items as n}
					<a
						href={'#/' + encodeURIComponent(n)}
						aria-current={name === n ? 'page' : undefined}
						class="text-muted-foreground hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:text-foreground block rounded-md px-3 py-1.5 text-sm aria-[current=page]:font-medium"
						>{n}</a
					>
				{/each}
			{/if}
		{/each}
		{#if !matches.some((g) => g.items.length)}<p class="type-meta mt-3">
				No matching pages
			</p>{/if}
	</nav>
	<div class="md:hidden">
		<SimpleSelect
			class="w-full"
			label="Documentation"
			options={pages.map((value) => ({ value, label: value }))}
			bind:value={
				() => name, (n) => (location.hash = '#/' + encodeURIComponent(n))
			}
		/>
	</div>
	<main class="min-w-0">
		<p class="type-meta mb-3">
			{#if name === 'Overview'}{names.length} components and blocks · {examples.length}
				working examples{:else}{group.name} / {name}{/if}
		</p>
		<h1
			class="text-[clamp(1.75rem,9vw,2.25rem)] font-semibold tracking-tight wrap-anywhere sm:text-5xl"
		>
			{name === 'Overview' ? 'Epicenter UI' : name}
		</h1>
		{#if name === 'Overview'}
			<p class="mt-4 max-w-xl text-lg leading-relaxed text-balance">
				A Svelte 5 design system for personal apps, heavily inspired by
				<a
					class="font-medium underline underline-offset-4"
					href="https://www.shadcn-svelte.com/">shadcn-svelte</a
				>.
			</p>
			<p class="text-muted-foreground mt-3 max-w-prose leading-relaxed">
				We follow its component names and APIs so familiar examples carry over.
				<a class="underline underline-offset-4" href="#/Foundations"
					>Epicenter’s theme</a
				>
				sets the colors, spacing and typography. When the same pattern turns up across
				apps, we give it a name of its own, like
				<a class="underline underline-offset-4" href="#/Thread">Thread</a> for
				conversations or
				<a class="underline underline-offset-4" href="#/Reply">Reply</a> for composing
				a message.
			</p>
			<div class="mt-6 flex gap-3">
				<Button
					command={{ label: 'Get started', href: '#/Installation' }}
				/><Button
					variant="outline"
					command={{ label: 'Explore Card', href: '#/Card' }}
				/>
			</div>
		{:else if name === 'Installation'}
			<p class="mt-5">
				Add the package to a Svelte 5 app with Tailwind CSS 4 and the Tailwind
				Vite plugin.
			</p>
			<p class="text-muted-foreground mt-3 text-sm">
				This gallery follows main (v{__VERSION__}). Check
				<a class="underline" href="https://www.npmjs.com/package/@epicenter/ui"
					>the latest npm release</a
				> for availability.
			</p>
			<pre class="code">bun add @epicenter/ui svelte-sonner mode-watcher</pre>
			<h2 class="type-heading mt-7">Load the theme in your stylesheet</h2>
			<pre
				class="code">@import "@epicenter/ui/theme.css";{'\n'}@source ".";</pre>
			<h2 class="type-heading mt-7">Use a component</h2>
			<pre class="code">&lt;script lang="ts"&gt;
  import &#123; Button &#125; from "@epicenter/ui";
&lt;/script&gt;

&lt;Button command=&#123;save&#125; /&gt;</pre>
			<a class="underline" href={root + '#using-it-from-an-app'}
				>Full setup guide</a
			>
		{:else if name === 'Foundations'}
			<p class="mt-4">
				Tune the theme below. Your settings follow you through the examples
				until you reload.
			</p>
			<div class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
				{#each ['background', 'card', 'secondary', 'muted', 'foreground', 'primary', 'accent', 'destructive', 'border'] as token}
					<div class="overflow-hidden rounded-lg border">
						<div
							class="h-16 border-b"
							style:background={'var(--' + token + ')'}
						></div>
						<code class="block p-2 text-xs">--{token}</code>
					</div>
				{/each}
			</div>
			<h2 class="type-heading mt-8">Typography</h2>
			{#each ['type-title', 'type-heading', 'type-body', 'type-meta'] as style}
				<div
					class="flex flex-wrap items-center justify-between gap-2 border-b py-3"
				>
					<span class={style}>A note for tomorrow</span><code class="type-meta"
						>.{style}</code
					>
				</div>
			{/each}
			<h2 class="type-heading mt-8">Shape and spacing</h2>
			<div class="my-4 flex flex-wrap gap-3">
				{#each ['--radius', '--control-radius'] as token}<div
						class="border p-4 text-sm"
						style:border-radius={'var(' + token + ')'}
					>
						{token}
					</div>{/each}
			</div>
			<p class="type-body">
				Controls are 36px high by default. Give selectable rows at least 40px
				and let longer content wrap. Use an open Section for a group on the page
				and a Card for a separate surface.
			</p>
		{:else}
			<p class="text-muted-foreground mt-4 max-w-prose leading-relaxed">
				{doc?.hint ?? selected.hint}
			</p>
			{#if doc}
				<div class="mt-4 flex flex-wrap gap-4 text-sm">
					<a
						class="underline"
						href={name === 'ResizablePane'
							? 'https://paneforge.com/'
							: root + '/src/' + doc.files[0] + '.svelte'}>Source</a
					>
					{#if upstream.includes(name)}<a
							class="underline"
							href={'https://www.shadcn-svelte.com/docs/components/' + doc.slug}
							>shadcn-svelte ↗</a
						>{/if}
				</div>
			{/if}
		{/if}
		<Surfaces {dark} />
		{#if name !== 'Installation' && name !== 'Foundations'}
			{#if related.length > 1}
				<nav class="mb-4 flex flex-wrap gap-2 text-sm" aria-label="Examples">
					{#each related as e}<a
							class="aria-[current=true]:bg-secondary hover:bg-muted rounded-md px-2 py-1"
							aria-current={e === selected ? 'true' : undefined}
							href={'#/' + name + '?example=' + e.name}>{e.name}</a
						>{/each}
				</nav>
			{/if}
			<div class="mb-2 flex items-center justify-between gap-3">
				<h2 class="type-heading">
					{name === selected.name ? 'Preview' : selected.name}
				</h2>
				<IconButton command={{ label: 'Reset example', run: () => reset++ }}
					><RotateCcw /></IconButton
				>
			</div>
			{#snippet demo()}{#key selected.name + reset}<Demo />{/key}{/snippet}
			{#if selected.name === 'Accounts'}{@render demo()}{:else}
				<div class:workbench={name === 'Overview'}>
					<Card.Root
						class={name === 'Overview'
							? 'mx-auto block max-w-md p-4 sm:p-6'
							: 'block p-4 sm:p-7'}>{@render demo()}</Card.Root
					>
				</div>
			{/if}
			{#key name + selected.name}
				<details class="border-b py-4 text-sm">
					<summary class="cursor-pointer font-medium">Svelte source</summary>
					<div class="mt-3 flex items-center justify-between">
						<code>{selected.name}.svelte</code><Button
							variant="ghost"
							command={{ label: copied || 'Copy code', run: copy }}
						/>
					</div>
					<pre class="code"><code>{code.trim()}</code></pre>
				</details>
				{#if doc}
					<details class="border-b py-4 text-sm">
						<summary class="cursor-pointer font-medium">API reference</summary>
						<p class="mt-3">
							Import <code>{name}</code> from <code>@epicenter/ui</code>. The
							types below come from this build.
						</p>
						{#each doc.types as type}<pre class="code">{type}</pre>{/each}
					</details>
				{/if}
			{/key}
			<div class="mt-5 flex flex-wrap gap-2">
				{#each selected.parts as part}<a
						class="hover:bg-muted rounded-md border px-2 py-1 font-mono text-xs"
						href={'#/' + encodeURIComponent(part)}>{part}</a
					>{/each}
			</div>
		{/if}
		{#if name === 'Overview'}
			<h2 class="type-heading mt-9">Explore by task</h2>
			<div class="mt-3 grid gap-3 sm:grid-cols-2">
				{#each examples.filter( (e) => ['History', 'Accounts', 'Conversation', 'Editor'].includes(e.name) ) as e}
					<a
						class="hover:bg-muted rounded-xl border p-4"
						href={'#/' + encodeURIComponent(e.name)}
						><strong class="font-medium">{e.name} ↗</strong>
						<p class="type-meta mt-1">{e.hint}</p></a
					>
				{/each}
			</div>
		{/if}
	</main>
</div>
