<!--
	A modal panel over the page: a quick switcher, a confirmation, or a short form. Native `<dialog>` gives
	it focus trapping, Escape to close, and the backdrop; Escape is caught here so closing the dialog never
	also triggers a screen-level Escape handler behind it.

	`open` is bindable. `label` names the dialog for screen readers. `top` stays pinned above the scrolling
	body, for a search box or tabs; `children` scrolls inside the remaining room. When `open` turns true, any
	`[autofocus]` field inside takes focus once mounted; clicking the backdrop or a link inside closes it.
-->
<script lang="ts">
	import { type Snippet, tick } from 'svelte';
	import type { KeyBindingsInput } from './keyboard.js';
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

	createKeyboardOverlay(() => open);
	useKeyboard(() => open && shortcuts);

	let dialog = $state<HTMLDialogElement | null>(null);
	let backdropPress = false;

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
	data-slot="dialog"
	class="dialog"
	aria-label={label}
	onclose={() => { open = false; }}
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
		} else if (event.target instanceof Element && event.target.closest('a[href]')) {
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
