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
	import { mergeProps, Tooltip } from 'bits-ui';

	import Button, { buttonState } from './Button.svelte';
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
		<Tooltip.Portal>
			<Tooltip.Content
				side="top"
				class="data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 bg-foreground text-background z-50 inline-flex w-fit max-w-xs origin-(--bits-tooltip-content-transform-origin) items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
			>
				{label}
				{#if hint}<Shortcut keys={hint} />{/if}
				<Tooltip.Arrow>
					{#snippet child({ props })}
						<div
							class="bg-foreground fill-foreground z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] data-[side=bottom]:-translate-x-1/2 data-[side=bottom]:-translate-y-[calc(-50%_+_1px)] data-[side=left]:-translate-y-[calc(50%_-_3px)] data-[side=right]:translate-x-[calc(50%_+_2px)] data-[side=right]:translate-y-1/2 data-[side=top]:translate-x-1/2 data-[side=top]:translate-y-[calc(-50%_+_2px)]"
							{...props}
						></div>
					{/snippet}
				</Tooltip.Arrow>
			</Tooltip.Content>
		</Tooltip.Portal>
	</Tooltip.Root>
</Tooltip.Provider>
