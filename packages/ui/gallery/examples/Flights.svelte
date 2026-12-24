<script lang="ts">
	import { ToggleGroup } from '@epicenter/ui';
	const stops = [
		{
			label: 'Departure',
			value: 'SFO',
			place: 'San Francisco',
			scheduled: '09:40',
			estimated: '09:55',
			gate: 'B12',
		},
		{
			label: 'Arrival',
			value: 'SEA',
			place: 'Seattle',
			scheduled: '11:55',
			estimated: '12:05',
			gate: 'C8',
		},
	];
	let selected = $state('SFO');
	let stop = $derived(stops.find((s) => s.value === selected)!);
</script>

<ToggleGroup.Root type="single" aria-label="Flight times" bind:value={selected}>
	{#each stops as stop (stop.value)}
		<ToggleGroup.Item value={stop.value}>{stop.label}</ToggleGroup.Item>
	{/each}
</ToggleGroup.Root>
<div class="mt-4" aria-live="polite">
	<p class="font-medium">{stop.place} · {stop.value}</p>
	<dl class="mt-2 text-sm tabular-nums">
		{#each [['Scheduled', stop.scheduled], ['Estimated', stop.estimated], ['Gate', stop.gate]] as pair}
			<div class="flex items-center justify-between gap-3 border-t py-2">
				<dt class="type-meta">{pair[0]}</dt>
				<dd>{pair[1]}</dd>
			</div>
		{/each}
	</dl>
</div>
