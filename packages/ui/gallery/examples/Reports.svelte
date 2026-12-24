<script lang="ts">
	import { ToggleGroup } from '@epicenter/ui';
	let period = $state('Weekly');
</script>

<h2 class="type-heading">Report period</h2>
<p class="type-meta my-3">Choose the time range for this report.</p>
<ToggleGroup.Root type="single" aria-label="Limit" bind:value={period}>
	<ToggleGroup.Item value="Weekly">Weekly</ToggleGroup.Item>
	<ToggleGroup.Item value="Daily">Daily</ToggleGroup.Item>
</ToggleGroup.Root>
<div class="mt-4 flex items-center justify-between gap-3 border-t py-3">
	<span>Sample · {period}</span><strong
		>{period === 'Weekly' ? '2' : '98'}% left</strong
	>
</div>
