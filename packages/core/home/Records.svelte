<script lang="ts">
	import { Button, Input, route, State } from '@epicenter/ui';

	import { type Catalog, filePath, recordBody, type Rows } from './model.js';

	let {
		collection,
		rows,
		current,
		search = $bindable(),
		refresh,
	}: {
		collection: Catalog['collections'][number];
		rows: Rows;
		current?: Rows[number]['data'];
		search: string;
		refresh: () => void;
	} = $props();
	let limit = $state(100);
	const errors = $derived(
		rows.flatMap((row) => (row.error ? [row.error] : [])),
	);
	const records = $derived(
		rows.flatMap((row) => (row.error ? [] : [row.data])),
	);
	const matches = $derived(
		records.filter(
			(item) =>
				!search ||
				JSON.stringify(item).toLowerCase().includes(search.toLowerCase()),
		),
	);
	const columns = $derived(
		collection.fields.includes('title')
			? [
					'title',
					...collection.fields.filter((key) => key !== 'title'),
					'id',
					'body',
				]
			: ['id', ...collection.fields, 'body'],
	);
	function text(record: object, key: string) {
		const value = Object.hasOwn(record, key)
			? Reflect.get(record, key)
			: undefined;
		return typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
	}
</script>

{#if current}
	<article class="max-w-3xl">
		{#if current.body}
			<p class="leading-relaxed wrap-anywhere whitespace-pre-wrap">
				{#each recordBody(current.body, current.path) as part}
					{#if part.href}<a
							class="underline underline-offset-2"
							href={part.href}>{part.text}</a
						>{:else}{part.text}{/if}
				{/each}
			</p>
		{/if}
		{#if current.path}
			<Button
				variant="outline"
				class="mt-4"
				href={'/files/' + filePath(current.path.split('/'))}>Open file</Button
			>
		{/if}
		<dl class="mt-6">
			{#each collection.fields as key}
				{#if key !== 'title' || !text(current, key)}
					<div
						class="grid gap-2 border-t py-3 text-sm sm:grid-cols-[10rem_1fr]"
					>
						<dt class="text-muted-foreground wrap-anywhere">{key}</dt>
						<dd class="min-w-0 wrap-anywhere whitespace-pre-wrap">
							{#if !Object.hasOwn(current, key)}<span class="type-meta"
									>Not set</span
								>
							{:else}{text(current, key) || '""'}{/if}
						</dd>
					</div>
				{/if}
			{/each}
		</dl>
	</article>
{:else}
	<div class="mb-4 flex items-center gap-3">
		<Input
			type="search"
			aria-label="Filter records"
			placeholder="Filter records"
			bind:value={search}
		/>
		<Button variant="outline" onclick={refresh}>Refresh</Button>
	</div>
	{#each errors as error}
		<State kind="failed">{error.message}</State>
	{/each}
	<p class="type-meta mb-2">
		{matches.length} record{matches.length === 1 ? '' : 's'} · Read only
	</p>
	<div class="bg-card overflow-auto rounded-xl">
		<table class="w-full text-left text-sm">
			<thead
				><tr
					>{#each columns as key}<th class="p-3 font-medium">{key}</th
						>{/each}</tr
				></thead
			>
			<tbody>
				{#each matches.slice(0, limit) as row}
					<tr class="hover:bg-secondary border-t">
						{#each columns as key, i}
							<td class="max-w-64 truncate p-3">
								{#if i === 0}
									<a
										class="text-primary font-medium hover:underline"
										href={route.href('data', collection.name, row.id)}
										>{text(row, key) || row.id}</a
									>
								{:else}{text(row, key)}{/if}
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if matches.length > limit}<Button
			variant="outline"
			class="mt-4"
			onclick={() => (limit += 100)}>Show more</Button
		>{/if}
{/if}
