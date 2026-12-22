<script lang="ts">
	import { Dialog, mergeProps } from 'bits-ui';
	import type { HTMLDialogAttributes } from 'svelte/elements';

	import {
		getDialog,
		insideNativeModal,
		setDialogLabels,
	} from './dialog-context.js';
	import { defaultKeyboard } from './keyboard.js';
	import { createKeyboardOverlay, useKeyboard } from './keyboard.svelte.js';
	import { isPlainClick } from './route.js';
	import { cn } from './utils.js';

	let {
		ref: dialog = $bindable(null),
		id,
		class: className,
		children,
		...props
	}: Omit<
		HTMLDialogAttributes,
		'open' | 'oncancel' | 'onclose' | 'onkeydown' | 'onmousedown' | 'onclick'
	> & {
		ref?: HTMLDialogElement | null;
	} = $props();

	const root = getDialog();
	const open = $derived(root.isOpen());
	const labels = $state<{ title?: string; description?: string }>({});
	setDialogLabels(labels);
	const inline = insideNativeModal();
	const overlay = createKeyboardOverlay(root.isOpen);
	useKeyboard(() => open && root.shortcuts());

	let dismissOnClick = false;

	// Rotation can shrink the visible area without another focus event.
	// Scroll the body alone so a pinned search field stays in place.
	function fitKeyboard(node: HTMLDialogElement) {
		const viewport = window.visualViewport;
		if (!viewport) return;
		const body =
			node.querySelector<HTMLElement>(':scope > [data-slot="dialog-body"]') ??
			node;
		const observer = new ResizeObserver(() => {
			const field = document.activeElement;
			if (
				viewport.scale !== 1 ||
				!field ||
				field === body ||
				!body.contains(field)
			)
				return;
			const box = body.getBoundingClientRect();
			const rect = field.getBoundingClientRect();
			if (rect.top < box.top || rect.height > box.height) {
				body.scrollTop += rect.top - box.top;
			} else if (rect.bottom > box.bottom) {
				body.scrollTop += rect.bottom - box.bottom;
			}
		});
		const fit = () => {
			const { height, offsetTop, scale } = viewport;
			const usable =
				scale === 1 &&
				height > 0 &&
				Number.isFinite(height) &&
				Number.isFinite(offsetTop);
			node.style.setProperty(
				'--dialog-viewport',
				usable ? height + 'px' : null,
			);
			node.style.setProperty(
				'--dialog-offset',
				usable ? offsetTop + 'px' : null,
			);
			node.toggleAttribute('data-short', usable && height < 190);
		};
		fit();
		observer.observe(body);
		viewport.addEventListener('resize', fit);
		viewport.addEventListener('scroll', fit);
		return () => {
			observer.disconnect();
			viewport.removeEventListener('resize', fit);
			viewport.removeEventListener('scroll', fit);
		};
	}
</script>

<Dialog.Portal disabled={inline}>
	<!-- Dismiss on a complete backdrop click. Dragging into the form must leave it open. -->
	<Dialog.Overlay
		data-slot="dialog-overlay"
		class="fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs"
		onpointerdown={() => {
			dismissOnClick = overlay.isTop();
		}}
		onmousedown={(event) => event.preventDefault()}
		onclick={() => {
			if (dismissOnClick && overlay.isTop()) root.close();
		}}
	/>
	<Dialog.Content
		id={id ?? undefined}
		onInteractOutside={(event) => event.preventDefault()}
		onOpenAutoFocus={(event) => {
			const target = dialog?.querySelector<HTMLElement>('[autofocus]');
			if (!target) return;
			event.preventDefault();
			target.focus();
		}}
		onkeydown={(event) => {
			if (event.key !== 'Escape' || !overlay.isTop()) return;
			defaultKeyboard.handleBubble(event);
			if (event.defaultPrevented) event.stopPropagation();
		}}
		onclick={(event) => {
			if (
				isPlainClick(event) &&
				event.target instanceof Element &&
				event.target.closest('a[href]')
			)
				root.close();
		}}
	>
		{#snippet child({ props: bits })}
			<!-- Preserve the HTMLDialogElement ref and form method="dialog".
			     Bits owns modality. This element never enters the browser's top layer. -->
			<dialog
				bind:this={dialog}
				{...mergeProps(props, bits)}
				{open}
				data-slot="dialog-content"
				class={cn(
					'dialog bg-popover text-popover-foreground ring-foreground/10 z-50 w-full max-w-[calc(100%_-_2rem)] gap-6 rounded-xl p-6 text-sm ring-1 outline-none data-short:gap-0 data-short:px-4 data-short:py-1 sm:max-w-md',
					className,
				)}
				aria-labelledby={props['aria-labelledby'] ??
					(props['aria-label'] ? undefined : labels.title)}
				aria-describedby={props['aria-describedby'] ?? labels.description}
				onclose={(event) => {
					if (event.currentTarget === dialog && !dialog.open) root.close();
				}}
				{@attach fitKeyboard}
			>
				{#if open}{@render children?.()}{/if}
			</dialog>
		{/snippet}
	</Dialog.Content>
</Dialog.Portal>
