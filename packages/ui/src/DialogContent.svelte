<script lang="ts">
	import { tick } from 'svelte';
	import type { HTMLDialogAttributes } from 'svelte/elements';
	import { getDialog, markNativeModal, setDialogLabels } from './dialog-context.js';
	import { isPlainClick } from './route.js';
	import { defaultKeyboard } from './keyboard.js';
	import { createKeyboardOverlay, useKeyboard } from './keyboard.svelte.js';
	import { cn } from './utils.js';

	let {
		ref: dialog = $bindable(null),
		class: className,
		children,
		...props
	}: Omit<HTMLDialogAttributes, 'open' | 'oncancel' | 'onclose' | 'onkeydown' | 'onmousedown' | 'onclick'> & {
		ref?: HTMLDialogElement | null;
	} = $props();

	const root = getDialog();
	const open = $derived(root.isOpen());
	const labels = $state<{ title?: string; description?: string }>({});
	setDialogLabels(labels);
	markNativeModal();
	const overlay = createKeyboardOverlay(root.isOpen);
	useKeyboard(() => open && root.shortcuts());

	let backdropPress = false;

	// A focused search field can pan the visible viewport as well as shrink it.
	// Leave pinch zoom and panning to the browser.
	$effect(() => {
		const node = dialog;
		const viewport = window.visualViewport;
		if (!node || !open || !viewport) return;
		function reset() {
			node?.style.removeProperty('--dialog-viewport');
			node?.style.removeProperty('--dialog-offset');
		}
		const fit = () => {
			if (viewport.scale !== 1) return reset();
			node.style.setProperty('--dialog-viewport', viewport.height + 'px');
			node.style.setProperty('--dialog-offset', viewport.offsetTop + 'px');
		};
		fit();
		viewport.addEventListener('resize', fit);
		viewport.addEventListener('scroll', fit);
		return () => {
			viewport.removeEventListener('resize', fit);
			viewport.removeEventListener('scroll', fit);
			reset();
		};
	});

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			void tick().then(() => {
				dialog?.querySelector<HTMLElement>('[autofocus]')?.focus();
			});
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});
</script>

<dialog
	bind:this={dialog}
	{...props}
	data-slot="dialog-content"
	class={cn("dialog bg-popover text-popover-foreground ring-foreground/10 w-full max-w-[calc(100%_-_2rem)] gap-6 rounded-xl p-6 text-sm ring-1 sm:max-w-md outline-none", className)}
	aria-labelledby={props['aria-labelledby'] ?? (props['aria-label'] ? undefined : labels.title)}
	aria-describedby={props['aria-describedby'] ?? labels.description}
	oncancel={event => {
		// Escape restores focus before the queued close event. Accept an immediate reopen.
		if (!event.defaultPrevented) root.close();
	}}
	onclose={event => {
		// Native close is queued. The same dialog may already have opened again.
		if (!event.currentTarget.open) root.close();
	}}
	onkeydown={(event) => {
		// Bits UI overlays (Popover, Select) listen for Escape on `document` bubble,
		// ahead of `window`. When this Dialog is the topmost overlay, run its scoped
		// Escape handlers here and stop propagation before `document` sees it.
		if (event.key === 'Escape' && overlay.isTop()) {
			defaultKeyboard.handleBubble(event);
			event.stopPropagation();
		}
	}}
	onmousedown={(event) => {
		backdropPress = event.target === event.currentTarget;
		if (backdropPress) event.preventDefault();
	}}
	onclick={(event) => {
		const box = event.currentTarget.getBoundingClientRect();
		const outside =
			event.clientX < box.left ||
			event.clientX > box.right ||
			event.clientY < box.top ||
			event.clientY > box.bottom;
		const backdrop = backdropPress && event.target === event.currentTarget && outside;
		const link = isPlainClick(event) && event.target instanceof Element && event.target.closest('a[href]');
		if (backdrop || link) {
			event.currentTarget.close();
			root.close();
		}
		backdropPress = false;
	}}
>
	{#if open}{@render children?.()}{/if}
</dialog>
