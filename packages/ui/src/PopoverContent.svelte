<script lang="ts">
	import { Popover } from 'bits-ui';
	import type { ComponentProps } from 'svelte';

	import { insideNativeModal } from './dialog-context.js';
	import { createKeyboardOverlay } from './keyboard.svelte.js';
	import { getPopoverOpen } from './popover-context.js';
	import { cn } from './utils.js';

	const modal = insideNativeModal();
	let {
		ref = $bindable(null),
		class: className,
		portalProps = modal ? { disabled: true } : undefined,
		sideOffset = 4,
		collisionPadding = 8,
		align = 'start',
		...props
	}: Popover.ContentProps & {
		portalProps?: Omit<ComponentProps<typeof Popover.Portal>, 'children'>;
	} = $props();

	// Keep the trigger in its parent keyboard scope, even while the panel is open.
	createKeyboardOverlay(getPopoverOpen());
</script>

<Popover.Portal {...portalProps}>
	<Popover.Content
		bind:ref
		data-slot="popover-content"
		{sideOffset}
		strategy={modal ? 'fixed' : undefined}
		{collisionPadding}
		{align}
		class={cn(
			'bg-popover text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 data-[side=inline-start]:slide-in-from-right-2 data-[side=inline-end]:slide-in-from-left-2 z-50 flex max-h-(--bits-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] origin-(--bits-popover-content-transform-origin) flex-col gap-4 overflow-y-auto rounded-md p-4 text-sm shadow-md ring-1 outline-hidden duration-100',
			className,
		)}
		{...props}
	/>
</Popover.Portal>
