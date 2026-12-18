<script lang="ts">
	import { fieldAttributes, getField } from "./field-context.js";
	import { ariaKeyShortcut, isVisibleControl } from "./keyboard.js";
	import { useKeyboard } from "./keyboard.svelte.js";
	import { cn } from "./utils.js";
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from "svelte/elements";

	type InputType = Exclude<HTMLInputTypeAttribute, "file">;

	// A file picker is a hidden native input behind a button, so there is no file box here.
	type Props = Omit<HTMLInputAttributes, "type" | "files"> & {
		type?: InputType;
		ref?: HTMLInputElement | null;
		/** Keyboard shortcut that focuses this input (e.g. `'/'` on a search box). */
		shortcut?: string;
	};

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
		shortcut,
		class: className,
		"data-slot": dataSlot = "input",
		...restProps
	}: Props = $props();

	useKeyboard(
		() =>
			shortcut && {
				[shortcut]: () => {
					if (!isVisibleControl(ref)) return false;
					ref?.focus();
				},
			},
		{ describe: () => !isVisibleControl(ref) ? undefined : ref?.disabled ? false : restProps["aria-label"] || (shortcut === "i" ? "Edit" : "Search") },
	);

	const field = getField();
</script>

<input
	bind:this={ref}
	data-slot={dataSlot}
	class={cn(
		"field disabled:pointer-events-none disabled:cursor-not-allowed w-full min-w-0 h-(--control-height) rounded-(--control-radius) px-(--field-padding) py-(--field-padding-y)",
		className
	)}
	{type}

	aria-keyshortcuts={restProps["aria-keyshortcuts"] ?? (shortcut ? ariaKeyShortcut(shortcut) : undefined)}
	bind:value
	{...restProps}
	{...fieldAttributes(field, restProps)}
/>
