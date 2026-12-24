<!-- A labelled stock icon button with hover tooltip and keyboard hint. -->
<script lang="ts" module>
	import type { Snippet } from 'svelte';

	import type { ButtonProps } from './Button.svelte';
	import type { Command } from './commands.js';
	import Shortcut from './Shortcut.svelte';

	export type IconButtonProps = Omit<
		ButtonProps,
		'size' | 'children' | 'aria-label' | 'showShortcut'
	> &
		({ label: string } | { command: Command; label?: never }) & {
			size?: 'default' | 'xs' | 'sm' | 'lg';
			/** The icon. */
			children: Snippet;
		};
</script>

<script lang="ts">
	import { mergeProps } from 'bits-ui';

	import Button, { buttonState } from './Button.svelte';
	import * as Tooltip from './tooltip.js';
	import { cn } from './utils.js';

	let {
		label: explicitLabel,
		variant = 'ghost',
		size = 'default',
		ref = $bindable(null),
		children,
		...restProps
	}: IconButtonProps = $props();

	const {
		command: action,
		disabled,
		pending,
		hint,
	} = $derived(buttonState(restProps));
	const label = $derived(explicitLabel ?? action?.label);
</script>

<!--
	mergeProps joins classes and runs both sides' handlers; for any other prop the later object wins. The
	caller's props go last, so an outer trigger such as a popover's keeps its id, data-state and aria-expanded.
	The tooltip does not need its id on the element: it finds the button through its own attachment.
-->
<Tooltip.Provider delayDuration={300} skipDelayDuration={150}>
	<Tooltip.Root>
		<Tooltip.Trigger {disabled}>
			{#snippet child({ props })}
				{@const merged = mergeProps(props, restProps)}
				<Button
					bind:ref
					{...merged}
					size={size === 'default' ? 'icon' : `icon-${size}`}
					class={cn('icon-button', merged.class)}
					{variant}
					{disabled}
					showShortcut={false}
					tabindex={disabled ? -1 : merged.tabindex}
					aria-label={label}
				>
					{#if !pending}{@render children()}{/if}
				</Button>
			{/snippet}
		</Tooltip.Trigger>
		<Tooltip.Content side="top">
			{label}
			{#if hint}<Shortcut keys={hint} />{/if}
		</Tooltip.Content>
	</Tooltip.Root>
</Tooltip.Provider>
