<!--
	The edge of a pane you drag to change its width. Put it inside the pane it resizes, on the `edge` that faces
	the other pane; the pane must be positioned and must not scroll itself. `size` is the pane's width in pixels,
	or undefined while the pane keeps its own default: the caller reads it, as `style:--width`, say. Arrows move
	the edge by `step` (four steps with Shift), Home and End go to `min` and `max`, and Enter or a double click
	returns to the default. `remember` keeps the width on this device under that name.
-->
<script lang="ts">
	let {
		label,
		edge,
		size = $bindable(),
		min = 240,
		max = Infinity,
		step = 16,
		remember,
	}: {
		/** The handle's name to a screen reader, such as "Preview width". */
		label: string;
		/** The pane's edge the handle sits on: `start` when the other pane comes before it. */
		edge: 'start' | 'end';
		/** The pane's width in pixels; undefined keeps the pane's default. */
		size?: number;
		min?: number;
		max?: number;
		/** Pixels an arrow key moves the edge. */
		step?: number;
		/** A name to keep the width under on this device. */
		remember?: string;
	} = $props();

	let handle: HTMLElement;
	let measured = $state(0);
	let dragging = $state(false);
	const key = $derived(remember && 'epicenter-ui:width:' + remember);

	// Storage can be unavailable or full; the width then lasts as long as the page.
	function stored(name: string) {
		try {
			const value = Number(localStorage.getItem(name));
			return value > 0 ? value : undefined;
		} catch {
			return undefined;
		}
	}
	function save() {
		if (!key) return;
		try {
			if (size === undefined) localStorage.removeItem(key);
			else localStorage.setItem(key, String(size));
		} catch {}
	}

	$effect(() => {
		if (key) size = stored(key);
	});

	$effect(() => {
		const pane = handle.parentElement;
		if (!pane) return;
		const observer = new ResizeObserver(() => (measured = Math.round(pane.getBoundingClientRect().width)));
		observer.observe(pane);
		return () => observer.disconnect();
	});

	// Measured now, not from the observer, which reports after the first frame.
	const current = () => size ?? Math.round(handle.parentElement?.getBoundingClientRect().width ?? 0);
	const clamp = (value: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)));
	// Moving the edge toward the other pane widens this one.
	const toward = () => (edge === 'end' ? 1 : -1) * (getComputedStyle(handle).direction === 'rtl' ? -1 : 1);

	function down(event: PointerEvent) {
		if (!event.isPrimary || event.button > 0) return;
		event.preventDefault();
		const from = current();
		const x = event.clientX;
		const sign = toward();
		handle.setPointerCapture(event.pointerId);
		dragging = true;
		// A frame under the pointer would take the drag; the root rule turns frames off until it ends.
		document.documentElement.dataset.resizing = '';
		const move = (next: PointerEvent) => (size = clamp(from + (next.clientX - x) * sign));
		const end = () => {
			handle.removeEventListener('pointermove', move);
			delete document.documentElement.dataset.resizing;
			dragging = false;
			save();
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('lostpointercapture', end, { once: true });
	}

	function reset() {
		size = undefined;
		save();
	}

	function keydown(event: KeyboardEvent) {
		const by = event.shiftKey ? step * 4 : step;
		const sign = toward();
		const from = current();
		let next: number | undefined;
		if (event.key === 'ArrowRight') next = from + by * sign;
		else if (event.key === 'ArrowLeft') next = from - by * sign;
		else if (event.key === 'Home') next = min;
		else if (event.key === 'End' && Number.isFinite(max)) next = max;
		else if (event.key === 'Enter') {
			event.preventDefault();
			return reset();
		} else return;
		event.preventDefault();
		event.stopPropagation();
		size = clamp(next);
		save();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (A focusable separator is ARIA's window splitter, a widget.) -->
<div
	bind:this={handle}
	data-slot="resizer"
	class="resizer"
	data-edge={edge}
	data-dragging={dragging ? '' : undefined}
	role="separator"
	aria-orientation="vertical"
	aria-label={label}
	aria-valuenow={size ?? measured}
	aria-valuemin={min}
	aria-valuemax={Number.isFinite(max) ? Math.max(min, max) : undefined}
	tabindex="0"
	onpointerdown={down}
	ondblclick={reset}
	onkeydown={keydown}
></div>
