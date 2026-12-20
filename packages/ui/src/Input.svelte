<script lang="ts">
	import { fieldAttributes, getField } from "./field-context.js";
	import { ariaKeyShortcut, isVisibleControl } from "./keyboard.js";
	import { useKeyboard } from "./keyboard.svelte.js";
	import { cn } from "./utils.js";
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from "svelte/elements";

	type InputType = Exclude<HTMLInputTypeAttribute, "file">;

	type Props = Omit<HTMLInputAttributes, "type" | "files"> & {
		ref?: HTMLInputElement | null;
		/** Keyboard shortcut that focuses this input (e.g. `'/'` on a search box). */
		shortcut?: string;
		variant?: "inset";
	} & ({ type: "file"; files?: FileList } | { type?: InputType; files?: undefined });

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
		files = $bindable(),
		shortcut,
		variant,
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
	const attributes = $derived({
		"data-slot": dataSlot,
		"data-variant": variant,
		class: cn("dark:bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 h-9 rounded-md border bg-transparent px-2.5 py-1 text-base shadow-xs transition-[color,box-shadow] file:h-7 file:text-sm file:font-medium focus-visible:ring-3 aria-invalid:ring-3 md:text-sm w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50", className),
		"aria-keyshortcuts": restProps["aria-keyshortcuts"] ?? (shortcut ? ariaKeyShortcut(shortcut) : undefined),
		...restProps,
		...fieldAttributes(field, restProps),
	});
</script>

{#if type === "file"}
	<input bind:this={ref} type="file" bind:files bind:value {...attributes} />
{:else}
	<input bind:this={ref} {type} bind:value {...attributes} />
{/if}
