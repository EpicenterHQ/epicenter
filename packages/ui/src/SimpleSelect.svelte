<!--
	A choice of one from a short list, shown as a button with the chosen option's label. `label` names the
	choice for a screen reader; the button shows only the option. Pass `icon` for a small picture before the
	label, and `class` for layout; any other attribute, such as `title`, goes on the button.
-->
<script lang="ts">
	import type { Component, ComponentProps } from 'svelte';

	import * as Select from './select.js';

	let {
		label,
		options,
		value = $bindable(''),
		icon: Icon,
		disabled = false,
		onOpenChange,
		...restProps
	}: Omit<
		ComponentProps<typeof Select.Trigger>,
		'children' | 'hasValue' | 'value'
	> & {
		/** What is being chosen, such as `Model`. Required outside Field unless an accessible name is supplied. */
		label?: string;
		options: readonly { value: string; label: string; disabled?: boolean }[];
		value?: string;
		icon?: Component;
		onOpenChange?: (open: boolean) => void;
	} = $props();

	const chosen = $derived(options.find((option) => option.value === value));
</script>

<Select.Root
	type="single"
	bind:value
	disabled={Boolean(disabled)}
	{onOpenChange}
	items={[...options]}
>
	<Select.Trigger aria-label={label} hasValue={!!chosen} {...restProps}>
		{#if Icon}<Icon aria-hidden="true" />{/if}
		<!-- A real option can have an empty value. Preserve its label and unknown values during refresh. -->
		<Select.Value>{chosen?.label ?? value}</Select.Value>
	</Select.Trigger>
	<Select.Content>
		{#each options as option (option.value)}
			<Select.Item
				value={option.value}
				label={option.label}
				disabled={option.disabled}
			/>
		{/each}
	</Select.Content>
</Select.Root>
