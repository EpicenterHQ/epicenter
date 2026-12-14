<!--
	A switch between a few views, such as Emails and Senders: a hollow whose chosen side is filled with the
	app's colour (`groove` in `controls.css`). One side is always chosen; choosing the chosen side again
	sets it again, so a binding can take that as "back to the top of this view". `label` names the switch
	for a screen reader; `item` draws an option's contents, such as a label and a count, instead of its
	label. `class` lays the switch out.
-->
<script lang="ts" generics="Option extends { value: string; label: string }">
	import { ToggleGroup } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { cn } from './utils.js';

	let {
		label,
		options,
		value = $bindable(''),
		item,
		class: className,
	}: {
		label: string;
		options: readonly Option[];
		value?: string;
		item?: Snippet<[Option]>;
		class?: string;
	} = $props();
</script>

<ToggleGroup.Root
	type="single"
	aria-label={label}
	bind:value={() => value, (next) => { value = next || value; }}
	class={cn('groove inline-flex w-fit flex-row items-center', className)}
>
	{#each options as option (option.value)}
		<ToggleGroup.Item
			value={option.value}
			class="groove-option inline-flex min-w-[calc(var(--control-height)-2*var(--groove-inset))] shrink-0 items-center justify-center gap-(--action-gap) px-(--option-padding) text-sm font-(--control-weight) whitespace-nowrap select-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
		>
			{#if item}{@render item(option)}{:else}{option.label}{/if}
		</ToggleGroup.Item>
	{/each}
</ToggleGroup.Root>
