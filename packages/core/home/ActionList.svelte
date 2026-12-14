<script lang="ts">
	import { Input, List, Row, State, route } from '@epicenter/ui';
	import type { AppListing } from '../src/call.js';
	let { apps }: { apps: AppListing[] } = $props();
	let search = $state('');
	const matches = $derived(apps.flatMap(app => app.actions.map(action => ({
		name: app.name + '.' + action.name, description: action.description, href: route.href('actions',app.name,action.name),
	}))).filter(a => search.toLowerCase().split(/\s+/).every(word => (a.name + ' ' + a.description).toLowerCase().includes(word))));
</script>

<Input class="mb-4" type="search" aria-label="Filter actions" placeholder="Filter actions" bind:value={search} />
<List label="Actions" variant="grouped">
	{#each matches as item (item.href)}
		<Row href={item.href} detail={item.description}>{item.name}</Row>
	{:else}<State kind="empty">No matching actions.</State>{/each}
</List>
