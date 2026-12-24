<script lang="ts">
	import {
		Button,
		Card,
		IconButton,
		Input,
		route,
		SimpleSelect,
	} from '@epicenter/ui';
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Moon from '@lucide/svelte/icons/moon';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Sun from '@lucide/svelte/icons/sun';
	import { type Component } from 'svelte';

	const screens = import.meta.glob<Component>('./examples/*.svelte', {
		eager: true,
		import: 'default',
	});
	const sources = import.meta.glob<string>('./examples/*.svelte', {
		eager: true,
		query: '?raw',
		import: 'default',
	});
	const examples = __EXAMPLES__.map(({ name, hint, parts }) => {
		const path = './examples/' + name + '.svelte';
		return {
			name,
			hint,
			parts,
			source: sources[path]!,
			component: screens[path]!,
		};
	});
	const count = new Set(examples.flatMap((example) => example.parts)).size;
	let dark = $state(matchMedia('(prefers-color-scheme: dark)').matches);
	let query = $state('');
	let reset = $state(0);
	let copyLabel = $state('Copy code');
	const active = $derived(
		examples.find((example) => example.name === route.segments[0]) ??
			examples[0]!,
	);
	const matches = $derived(
		examples.filter((example) =>
			[example.name, ...example.parts].some((part) =>
				part.toLowerCase().includes(query.trim().toLowerCase()),
			),
		),
	);
	$effect(() => {
		document.documentElement.classList.toggle('dark', dark);
	});
	$effect(() => {
		document.title = active.name + ' · Epicenter UI';
		copyLabel = 'Copy code';
	});

	async function copy() {
		const code = document.querySelector('pre code');
		try {
			await navigator.clipboard.writeText(active.source);
			copyLabel = 'Copied';
		} catch {
			if (code) window.getSelection()?.selectAllChildren(code);
			copyLabel = 'Code selected';
		}
	}
</script>

<header class="border-b">
	<div class="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-8">
		<span class="app-mark" aria-hidden="true"></span>
		<h1 class="app-name">Epicenter UI</h1>
		<span class="text-muted-foreground font-mono text-xs">{__VERSION__}</span>
		<div class="ms-auto flex items-center gap-3">
			<span class="text-muted-foreground hidden font-mono text-xs sm:block"
				>theme.css</span
			>
			<IconButton
				label={dark ? 'Use light mode' : 'Use dark mode'}
				onclick={() => (dark = !dark)}
			>
				{#if dark}<Sun />{:else}<Moon />{/if}
			</IconButton>
		</div>
	</div>
</header>

<main
	class="mx-auto grid max-w-6xl gap-6 px-4 pt-5 pb-16 sm:px-8 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-12 md:pt-10"
>
	<nav class="hidden md:block" aria-label="Examples">
		<Input
			type="search"
			aria-label="Find a component"
			placeholder="Find a component"
			bind:value={query}
		/>
		<h2 class="text-muted-foreground mt-7 mb-2 text-xs font-medium">
			Examples
		</h2>
		{#each matches as example}
			<a
				class="hover:bg-muted aria-[current=page]:bg-secondary block rounded-md px-3 py-2 text-sm aria-[current=page]:font-medium"
				href={'#/' + example.name}
				aria-current={active === example ? 'page' : undefined}
			>
				{example.name}
				{#if query}<span class="text-muted-foreground block text-xs">
						{example.parts
							.filter((p) =>
								p.toLowerCase().includes(query.trim().toLowerCase()),
							)
							.join(', ')}
					</span>{/if}
			</a>
		{:else}<p class="type-meta">No matching examples</p>{/each}
		<p class="text-muted-foreground mt-6 border-t pt-4 text-xs">
			{count} components in {examples.length} examples
		</p>
	</nav>
	<div class="md:hidden">
		<SimpleSelect
			label="Examples"
			class="w-full"
			options={examples.map(({ name }) => ({ label: name, value: name }))}
			bind:value={() => active.name, (name) => (location.hash = '/' + name)}
		/>
	</div>
	<section class="min-w-0">
		<div class="flex items-center justify-between gap-2">
			<h2 class="text-3xl font-semibold tracking-tight">{active.name}</h2>
			<IconButton label="Reset example" onclick={() => reset++}
				><RotateCcw /></IconButton
			>
		</div>
		<p class="text-muted-foreground mt-2 mb-6 max-w-xl text-sm leading-relaxed">
			{active.hint}
		</p>
		{#snippet example()}
			{#key active.name + reset}<active.component />{/key}
		{/snippet}
		{#if active.name === 'Accounts'}
			{@render example()}
		{:else}
			<Card.Root class="block p-4 sm:p-7">{@render example()}</Card.Root>
		{/if}
		<details class="mt-5 text-sm">
			<summary class="cursor-pointer font-medium">Svelte</summary>
			<div class="my-2 flex items-center justify-between gap-2">
				<span class="text-muted-foreground font-mono text-xs"
					>{active.name}.svelte</span
				>
				<Button variant="ghost" onclick={copy}>
					{#if copyLabel === 'Copied'}<Check />{:else}<Copy />{/if}{copyLabel}
				</Button>
			</div>
			<pre
				class="bg-muted/40 max-h-[60vh] overflow-auto rounded-lg border p-4 text-xs leading-relaxed"><code
					>{active.source.trim()}</code
				></pre>
		</details>
		<div
			class="text-muted-foreground mt-6 flex flex-wrap gap-x-4 gap-y-2 font-mono text-xs"
		>
			{#each active.parts as part}<span>{part}</span>{/each}
		</div>
		<details class="mt-8 border-t pt-4 text-sm">
			<summary class="cursor-pointer font-medium">How we build screens</summary>
			<p class="mt-4 max-w-prose leading-relaxed">
				Shadcn-svelte optimizes for developers who want their own design system.
				Epicenter UI optimizes for many agents building applications with one
				design system. Choose a screen pattern first. Use the kit’s controls at
				their default size and let the theme supply colour. When an example
				needs a new option, ask what decision it removes from the next app.
			</p>
			<p class="text-muted-foreground mt-3">
				Examples use sample data. Use Reset to start again.
			</p>
		</details>
	</section>
</main>
