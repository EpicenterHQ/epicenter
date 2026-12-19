<!--
	A choice of one from a short list, shown as a pill with the chosen option's label. `label` names the
	choice for a screen reader; the pill shows only the option. Pass `icon` for a small picture before the
	label, and `class` for layout; any other attribute, such as `title`, goes on the pill.
-->
<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { Select } from 'bits-ui';
	import type { Component } from 'svelte';
	import { createKeyboardOverlay } from './keyboard.svelte.js';
	import { fieldAttributes, getField } from './field-context.js';
	import { cn } from './utils.js';

	let {
		label,
		options,
		value = $bindable(''),
		icon: Icon,
		disabled = false,
		onOpenChange,
		class: className,
		...restProps
	}: Omit<Select.TriggerProps, 'children' | 'child' | 'value'> & {
		/** What is being chosen, such as `Model`. Required outside Field unless an accessible name is supplied. */
		label?: string;
		options: readonly { value: string; label: string }[];
		value?: string;
		icon?: Component;
		onOpenChange?: (open: boolean) => void;
	} = $props();

	let open = $state(false);
	createKeyboardOverlay(() => open);

	const chosen = $derived(options.find((option) => option.value === value));
	const field = getField();
</script>

<Select.Root type="single" bind:open bind:value disabled={Boolean(disabled)} {onOpenChange} items={[...options]}>
	<Select.Trigger
		aria-label={label}
		class={cn(
			'field flex h-(--control-height) w-fit min-w-0 items-center justify-between gap-(--icon-gap) rounded-(--control-radius) pr-[calc(var(--field-padding)-0.25rem)] pl-(--field-padding) whitespace-nowrap disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
			className,
		)}
		{...restProps}
		{...fieldAttributes(field, restProps)}
	>
		{#if Icon}<Icon aria-hidden="true" />{/if}
		<span class="truncate">{chosen?.label ?? value}</span>
		<ChevronDownIcon class="text-muted-foreground" />
	</Select.Trigger>
	<Select.Portal>
		<Select.Content
			sideOffset={4}
			class="bg-popover text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 relative z-50 max-h-(--bits-select-content-available-height) min-w-36 origin-(--bits-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg shadow-md ring-1 duration-100"
		>
			<Select.Viewport class="h-(--bits-select-anchor-height) w-full min-w-(--bits-select-anchor-width) scroll-my-1 p-1">
				{#each options as option (option.value)}
					<Select.Item
						data-slot="select-item"
						value={option.value}
						label={option.label}
						class="data-highlighted:not-data-selected:bg-foreground/8 data-disabled:text-muted-foreground relative flex h-(--control-height) w-full shrink-0 cursor-default items-center gap-(--control-gap) rounded-(--control-radius) pr-8 pl-(--field-padding) whitespace-nowrap outline-hidden select-none data-disabled:pointer-events-none"
					>
						{#snippet children({ selected })}
							{option.label}
							{#if selected}<CheckIcon class="pointer-events-none absolute right-2 size-4" />{/if}
						{/snippet}
					</Select.Item>
				{/each}
			</Select.Viewport>
		</Select.Content>
	</Select.Portal>
</Select.Root>
