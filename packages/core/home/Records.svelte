<script lang="ts">
	import { Button, Input, State, route } from '@epicenter/ui';
	import { filePath, type Catalog, type Rows } from './model.js';

	let { collection, rows, selected, refresh }: {
		collection: Catalog['collections'][number];
		rows: Rows;
		selected?: string;
		refresh: () => void;
	} = $props();
	let search = $state('');
	let limit = $state(100);
	const errors = $derived(rows.flatMap(row => row.error ? [row.error] : []));
	const records = $derived(rows.flatMap(row => row.error ? [] : [row.data]));
	const current = $derived(records.find(row => row.id === selected));
	const matches = $derived(records.filter(item => !search || JSON.stringify(item).toLowerCase().includes(search.toLowerCase())));
	const columns = $derived(collection.fields.includes('title') ? ['title',...collection.fields.filter(key => key !== 'title'),'id','body'] : ['id',...collection.fields,'body']);
	function text(record: object, key: string) {
		const value = Object.hasOwn(record,key) ? Reflect.get(record,key) : undefined;
		return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
	}
</script>
{#if selected !== undefined}
	{#if current}
		<dl class="grid gap-4 rounded-2xl bg-card p-5">
			{#each columns as key}
				<dt class="group-label">{key}</dt>
				<dd class="whitespace-pre-wrap [overflow-wrap:anywhere]">{#if !Object.hasOwn(current,key)}<span class="type-meta">Not set</span>{:else}{text(current,key) || '""'}{/if}</dd>
			{/each}
		</dl>
		{#if current.path}<Button class="mt-4" href={'/files/' + filePath(current.path.split('/'))}>Open file</Button>{/if}
	{:else}<State kind="empty">This record is unavailable.</State>{/if}
{:else}
	<div class="mb-4 flex items-center gap-3">
		<Input type="search" aria-label="Filter records" placeholder="Filter records" bind:value={search} />
		<Button onclick={refresh}>Refresh</Button>
	</div>
	{#each errors as error}
		<State kind="failed">{error.message}</State>
	{/each}
	<p class="type-meta mb-2">{matches.length} records · Read only</p>
	<div class="overflow-auto rounded-xl bg-card">
		<table class="w-full text-left text-sm">
			<thead><tr>{#each columns as key}<th class="p-3 font-medium">{key}</th>{/each}</tr></thead>
			<tbody>
				{#each matches.slice(0,limit) as row}
					<tr class="border-t hover:bg-secondary">
						{#each columns as key,i}
							<td class="max-w-64 truncate p-3">
								{#if i === 0}
									<a class="font-medium text-primary hover:underline" href={route.href('data',collection.name,row.id)}>{text(row,key) || row.id}</a>
								{:else}{text(row,key)}{/if}
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if matches.length > limit}<Button class="mt-4" onclick={() => limit += 100}>Show more</Button>{/if}
{/if}
