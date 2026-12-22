<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
	import { Select } from 'bits-ui';

	import { insideNativeModal } from './dialog-context.js';
	import { createKeyboardOverlay } from './keyboard.svelte.js';
	import { getSelectOpen } from './select-context.js';
	import { cn } from './utils.js';

	const modal = insideNativeModal();
	let {
		ref = $bindable(null),
		class: className,
		portalProps = modal ? { disabled: true } : undefined,
		sideOffset = 4,
		children,
		...props
	}: Omit<Select.ContentProps, 'child'> & {
		portalProps?: Omit<Select.PortalProps, 'children'>;
	} = $props();

	createKeyboardOverlay(getSelectOpen());
</script>

<Select.Portal {...portalProps}>
	<Select.Content
		bind:ref
		data-slot="select-content"
		{sideOffset}
		strategy={modal ? 'fixed' : undefined}
		class={cn(
			'bg-popover text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 data-[side=inline-start]:slide-in-from-right-2 data-[side=inline-end]:slide-in-from-left-2 **:data-[slot$=-item]:focus:bg-foreground/10 **:data-[slot$=-item]:data-highlighted:bg-foreground/10 **:data-[slot$=-separator]:bg-foreground/5 **:data-[slot$=-trigger]:focus:bg-foreground/10 **:data-[slot$=-trigger]:aria-expanded:bg-foreground/10! **:data-[variant=destructive]:focus:bg-foreground/10! **:data-[variant=destructive]:text-accent-foreground! **:data-[variant=destructive]:**:text-accent-foreground! relative z-50 max-h-(--bits-select-content-available-height) min-w-36 origin-(--bits-select-content-transform-origin) animate-none! overflow-x-hidden overflow-y-auto rounded-md shadow-md ring-1 duration-100',
			className,
		)}
		{...props}
	>
		<Select.ScrollUpButton
			data-slot="select-scroll-up-button"
			class="bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4"
			><ChevronUpIcon class="size-4" /></Select.ScrollUpButton
		>
		<Select.Viewport
			class="h-(--bits-select-anchor-height) w-full min-w-(--bits-select-anchor-width) scroll-my-1"
		>
			{@render children?.()}
		</Select.Viewport>
		<Select.ScrollDownButton
			data-slot="select-scroll-down-button"
			class="bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4"
			><ChevronDownIcon class="size-4" /></Select.ScrollDownButton
		>
	</Select.Content>
</Select.Portal>
