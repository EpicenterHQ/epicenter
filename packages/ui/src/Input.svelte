<script lang="ts">
	import { getField } from "./field-context.ts";
	import { cn } from "./utils.ts";
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from "svelte/elements";

	type InputType = Exclude<HTMLInputTypeAttribute, "file">;

	// A file picker is a hidden native input behind a button, so there is no file box here.
	type Props = Omit<HTMLInputAttributes, "type" | "files"> & { type?: InputType; ref?: HTMLInputElement | null };

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
	class: className,
		"data-slot": dataSlot = "input",
		// A box with no hint still needs one, so `:placeholder-shown` can tell empty from filled.
		placeholder = " ",
		...restProps
	}: Props = $props();

	const field = getField();

	// A date or time box shows its format, not a placeholder, so `:placeholder-shown` never
	// matches it; this marks it empty while it holds no value.
	const DATED = new Set(["date", "time", "datetime-local", "month", "week"]);
	const empty = $derived(DATED.has(type ?? "") && (value === undefined || value === null || value === ""));
</script>

<input
	bind:this={ref}
	data-slot={dataSlot}
	class={cn(
		"field placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed w-full min-w-0 text-base h-10 rounded-full px-3.5 py-1",
		className
	)}
	{type}
	{placeholder}
	data-empty={empty ? "" : undefined}
	id={field?.id}
	aria-invalid={field?.invalid || undefined}
	aria-describedby={field?.describedBy}
	bind:value
	{...restProps}
/>
