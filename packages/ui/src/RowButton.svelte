<!--
	A button that holds a few lines of words, such as a suggested reply: left-aligned body text that wraps,
	at least 40 high, with the corner of things that hold other things (`flat-row`). Tinted by default;
	`plain` is bare, as a list Row's button is.
-->
<script lang="ts" module>
	import type { ButtonProps } from "./Button.svelte";

	export type RowButtonProps = Omit<ButtonProps, "variant"> & {
		variant?: "default" | "plain";
	};
</script>

<script lang="ts">
	import Button from "./Button.svelte";
	import { cn } from "./utils.ts";

	let { variant = "default", ref = $bindable(null), class: className, ...restProps }: RowButtonProps = $props();
</script>

<Button
	bind:ref
	{variant}
	class={cn(
		"flat-row h-auto min-h-10 justify-start gap-3 px-3 text-left text-base font-normal whitespace-normal",
		className
	)}
	{...restProps}
/>
