<!--
	The larger pills above a list that narrow it: All, Unread, From people. One is always chosen, and it is
	filled with the app's colour, thinned, as anything on is. A `count` follows an option's words. The pills
	wrap; with `scroll` they keep to one line that scrolls sideways, for many long names such as Mail's views,
	and the chosen one is kept in sight.
-->
<script lang="ts">
	let { label, options, value = $bindable(), scroll = false }: {
		/** What the pills choose, for a screen reader: "Show". */
		label: string;
		options: readonly { value: string; label: string; count?: number }[];
		value?: string;
		/** One line that scrolls sideways, running the full width of what holds it, instead of wrapping. */
		scroll?: boolean;
	} = $props();

	let pills = $state<HTMLElement | null>(null);
	$effect(() => {
		void value;
		void options;
		if (scroll) pills?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
</script>

<div bind:this={pills} data-slot="filters" data-scroll={scroll ? '' : undefined} class="filters" role="group" aria-label={label}>
	{#each options as option (option.value)}
		<button type="button" class="flat flat-tint chip" aria-pressed={value === option.value} onclick={() => { value = option.value; }}>
			{option.label}
			{#if option.count !== undefined}<span class="chip-count">{option.count}</span>{/if}
		</button>
	{/each}
</div>
