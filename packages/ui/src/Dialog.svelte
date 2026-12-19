<!--
	A modal panel over the page: a quick switcher, a confirmation, or a short form. Native `<dialog>` gives
	it focus trapping, Escape to close, and the backdrop; Escape is caught here so closing the dialog never
	also triggers a screen-level Escape handler behind it.

	`open` is bindable. `label` names the dialog for screen readers. `top` stays pinned above the scrolling
	body, for a search box or tabs; `children` scrolls inside the remaining room. When `open` turns true, any
	`[autofocus]` field inside takes focus once mounted; clicking the backdrop or following a link in this tab closes it.
-->
<script lang="ts">
	import { isPlainClick } from './route.js';
	import { type Snippet, tick } from 'svelte';
	import { defaultKeyboard, type KeyBindingsInput } from './keyboard.js';
	import { createKeyboardOverlay, useKeyboard } from './keyboard.svelte.js';

	let {
		open = $bindable(false),
		label,
		shortcuts,
		top,
		children,
	}: {
		open?: boolean;
		label: string;
		/** Optional shortcuts owned by this dialog while open (e.g. `⌘K` to toggle it closed). */
		shortcuts?: KeyBindingsInput;
		top?: Snippet;
		children: Snippet;
	} = $props();

	const overlay = createKeyboardOverlay(() => open);
	useKeyboard(() => open && shortcuts);

	let dialog = $state<HTMLDialogElement | null>(null);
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
	data-slot="dialog-content"
	class="dialog bg-popover text-popover-foreground ring-foreground/10 w-full max-w-[calc(100%_-_2rem)] gap-6 rounded-xl p-6 text-sm ring-1 sm:max-w-md outline-none"
	aria-label={label}
	onclose={event => {
		// Native close is queued. The same dialog may already have opened again.
		if (!event.currentTarget.open) open = false;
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
		if (backdropPress && event.target === event.currentTarget && outside) {
			event.currentTarget.close();
		} else if (isPlainClick(event) && event.target instanceof Element && event.target.closest('a[href]')) {
			event.currentTarget.close();
		}
		backdropPress = false;
	}}
>
	{#if open}
		{#if top}<div class="dialog-top">{@render top()}</div>{/if}
		<div class="dialog-body">{@render children()}</div>
	{/if}
</dialog>
