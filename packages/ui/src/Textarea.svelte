<script lang="ts">
	import { fieldAttributes, getField } from "./field-context.js";
	import { cn } from "./utils.js";
	import type { HTMLTextareaAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		"data-slot": dataSlot = "textarea",
		// A box with no hint still needs one, so `:placeholder-shown` can tell empty from filled.
		placeholder = " ",
		...restProps
	}: Omit<HTMLTextareaAttributes, "children"> & { ref?: HTMLTextAreaElement | null } = $props();

	const field = getField();
</script>

<textarea
	bind:this={ref}
	data-slot={dataSlot}
	class={cn(
		"field disabled:pointer-events-none disabled:cursor-not-allowed w-full min-w-0 flex field-sizing-content min-h-[calc(2lh+2*var(--control-inset))] rounded-[min(var(--control-radius),var(--radius))] px-(--field-padding) py-(--control-inset)",
		className
	)}

	bind:value
	{placeholder}
	{...restProps}
	{...fieldAttributes(field, restProps)}></textarea>
