<!--
	A choice of one from a short list, shown as a button with the chosen option's label. `label` names the
	choice for a screen reader; the button shows only the option. Pass `icon` for a small picture before the
	label, and `class` for layout; any other attribute, such as `title`, goes on the button.
-->
<script lang="ts">
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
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
		size = 'default',
		value = $bindable(''),
		icon: Icon,
		disabled = false,
		onOpenChange,
		class: className,
		...restProps
	}: Omit<Select.TriggerProps, 'children' | 'child' | 'value'> & {
		/** What is being chosen, such as `Model`. Required outside Field unless an accessible name is supplied. */
		label?: string;
		size?: 'default' | 'sm';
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
	<Select.Trigger data-slot="select-trigger" data-size={size}
		aria-label={label}
		class={cn(
			"border-input data-placeholder:text-muted-foreground dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 gap-1.5 rounded-md border bg-transparent py-2 pr-2 pl-2.5 text-sm shadow-xs transition-[color,box-shadow] focus-visible:ring-3 aria-invalid:ring-3 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:flex *:data-[slot=select-value]:gap-1.5 [&_svg:not([class*='size-'])]:size-4 flex w-fit items-center justify-between whitespace-nowrap outline-none disabled:cursor-not-allowed disabled:opacity-50 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center [&_svg]:pointer-events-none [&_svg]:shrink-0",
			className,
		)}
		{...restProps}
		{...fieldAttributes(field, restProps)}
	>
		{#snippet child({ props })}
			<!-- Bits treats '' as missing. An option with that value is a real choice here. -->
			<button {...props} data-placeholder={chosen ? undefined : props['data-placeholder']}>
				{#if Icon}<Icon aria-hidden="true" />{/if}
				<span data-slot="select-value" class="truncate">{chosen?.label ?? value}</span>
				<ChevronDownIcon class="text-muted-foreground size-4 pointer-events-none" />
			</button>
		{/snippet}
	</Select.Trigger>
	<Select.Portal>
		<Select.Content data-slot="select-content"
			sideOffset={4}
			class="bg-popover text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 min-w-36 rounded-md shadow-md ring-1 duration-100 data-[side=inline-start]:slide-in-from-right-2 data-[side=inline-end]:slide-in-from-left-2 animate-none! supports-backdrop-filter:bg-popover/70 backdrop-blur-2xl backdrop-saturate-150 **:data-[slot$=-item]:focus:bg-foreground/10 **:data-[slot$=-item]:data-highlighted:bg-foreground/10 **:data-[slot$=-separator]:bg-foreground/5 **:data-[slot$=-trigger]:focus:bg-foreground/10 **:data-[slot$=-trigger]:aria-expanded:bg-foreground/10! **:data-[variant=destructive]:focus:bg-foreground/10! **:data-[variant=destructive]:text-accent-foreground! **:data-[variant=destructive]:**:text-accent-foreground! relative z-50 max-h-(--bits-select-content-available-height) origin-(--bits-select-content-transform-origin) overflow-x-hidden overflow-y-auto"
		>
			<Select.ScrollUpButton data-slot="select-scroll-up-button" class="bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4"><ChevronUpIcon class="size-4" /></Select.ScrollUpButton>
			<Select.Viewport class="h-(--bits-select-anchor-height) w-full min-w-(--bits-select-anchor-width) scroll-my-1">
				{#each options as option (option.value)}
					<Select.Item
						data-slot="select-item"
						value={option.value}
						label={option.label}
						class="focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2 relative flex w-full cursor-default items-center outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 data-highlighted:bg-accent data-highlighted:text-accent-foreground"
					>
						{#snippet children({ selected })}
							<span class="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
								{#if selected}<CheckIcon class="pointer-events-none" />{/if}
							</span>
							<span class="flex flex-1 gap-2 shrink-0 whitespace-nowrap">{option.label}</span>
						{/snippet}
					</Select.Item>
				{/each}
			</Select.Viewport>
			<Select.ScrollDownButton data-slot="select-scroll-down-button" class="bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4"><ChevronDownIcon class="size-4" /></Select.ScrollDownButton>
		</Select.Content>
	</Select.Portal>
</Select.Root>
