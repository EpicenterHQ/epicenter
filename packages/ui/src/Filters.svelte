<!--
	The larger pills above a list that narrow it: All, Unread, From people. One is always chosen, and it is
	filled with the app's colour, thinned, as anything on is. A `count` follows an option's words.
-->
<script lang="ts">
	let { label, options, value = $bindable() }: {
		/** What the pills choose, for a screen reader: "Show". */
		label: string;
		options: readonly { value: string; label: string; count?: number }[];
		value?: string;
	} = $props();
</script>

<div data-slot="filters" class="filters" role="group" aria-label={label}>
	{#each options as option (option.value)}
		<button type="button" class="flat flat-tint chip" aria-pressed={value === option.value} onclick={() => { value = option.value; }}>
			{option.label}
			{#if option.count !== undefined}<span class="chip-count">{option.count}</span>{/if}
		</button>
	{/each}
</div>
