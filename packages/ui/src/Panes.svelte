<!--
	Layout only: a list beside the thing that is open. Side by side when there is room; one at a time when
	there is not, as on a phone, where `open` says the thing is showing and the list is not. Pass resize to make
	the dividing line draggable. `side` is the list's pane, which scrolls; the children are the open thing's
	pane, a column for a Thread, Feed or Page with a Bar under it. The side is 20rem wide unless `--panes-side`
	says otherwise.
-->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { defaultKeyboard } from './keyboard.js';
	import { cn } from './utils.js';

	onMount(defaultKeyboard.listen);

	let { open = false, class: className, resize, side, children }: {
		/** Something is open, so one pane at a time shows it rather than the list. */
		open?: boolean;
		class?: string;
		/** Opt into a draggable separator. All sizes are in CSS pixels. */
		resize?: {
			label: string;
			minSide: number;
			minMain: number;
			defaultWidth: (available: number) => number;
			initialWidth?: number;
			/** Called on commit, with undefined on reset. */
			onChange?: (width: number | undefined) => void;
		};
		side: Snippet;
		children?: Snippet;
	} = $props();

	const minimum = $derived(resize?.minSide ?? 0);
	let available = $state(0);
	let preferred = $derived(resize?.initialWidth);
	let drag = $state<{ id: number; x: number; start: number; current: number; direction: number }>();
	// Shrinking a window must not overwrite the user's wider layout.
	const maximum = $derived(Math.max(minimum, available - (resize?.minMain ?? 0)));
	const clamp = (value: number) => Math.min(maximum, Math.max(minimum, Math.round(value)));
	const width = $derived(clamp(drag?.current ?? preferred ?? resize?.defaultWidth(available) ?? 0));

	function measure(node: HTMLElement) {
		// The first keystroke can arrive before ResizeObserver's first delivery.
		available = node.clientWidth;
		const observer = new ResizeObserver(() => { available = node.clientWidth; });
		observer.observe(node);
		return () => observer.disconnect();
	}

	function save(value?: number) {
		preferred = value;
		resize?.onChange?.(value);
	}

	function handleKey(event: KeyboardEvent & { currentTarget: HTMLElement }) {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
		const step = direction * (event.shiftKey ? 64 : 16);
		switch (event.key) {
			case 'ArrowLeft': save(clamp(width - step)); break;
			case 'ArrowRight': save(clamp(width + step)); break;
			case 'Home': save(minimum); break;
			case 'End': save(maximum); break;
			case 'Enter': save(); break;
			default: return;
		}
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<div data-slot="panes" class={cn('panes', className)} {@attach resize ? measure : undefined} style:--panes-side={resize ? `${width}px` : undefined} data-open={open ? '' : undefined}>
	<div class="panes-side">{@render side()}</div>
	{#if resize}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (A focusable separator is a keyboard-operated window splitter.) -->
		<div
			class="panes-divider"
			class:dragging={drag !== undefined}
			role="separator"
			tabindex="0"
			aria-label={resize.label}
			aria-orientation="vertical"
			aria-valuemin={minimum}
			aria-valuemax={maximum}
			aria-valuenow={width}
			aria-valuetext="{width} pixels"
			title="Drag or use arrow keys to resize. Double-click or press Enter to reset."
			onkeydown={handleKey}
			ondblclick={() => save()}
			onpointerdown={event => {
				if (!event.isPrimary || event.button !== 0) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
				drag = { direction, id: event.pointerId, x: event.clientX, start: width, current: width };
			}}
			onpointermove={event => {
				if (drag?.id === event.pointerId) drag.current = drag.start + drag.direction * (event.clientX - drag.x);
			}}
			onpointerup={event => {
				if (drag?.id !== event.pointerId) return;
				if (width !== drag.start) save(width);
				drag = undefined;
			}}
			onlostpointercapture={event => {
				if (drag?.id === event.pointerId) drag = undefined;
			}}
		></div>
	{/if}
	<div class="panes-main">{@render children?.()}</div>
</div>
