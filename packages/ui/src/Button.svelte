<script lang="ts" module>
	import { cn } from "./utils.ts";
	import Spinner from "./Spinner.svelte";
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";

	/**
	 * Only classes for layout live here. The look (raised, flat, the press,
	 * disabled and the focus ring) comes from `key` and `flat` in `../controls.css`.
	 * One size: every button is 40 high. A button that shows only an icon is
	 * `IconButton`; one that holds a few lines of words is `RowButton`.
	 */
	const BASE = "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 px-4 whitespace-nowrap text-sm font-semibold select-none disabled:pointer-events-none aria-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

	const VARIANTS = {
		// Raised: the one action that matters most on a screen. Never a destructive one.
		primary: "key",
		// Tinted: the everyday button.
		default: "flat flat-tint",
		// Bare: recedes, such as Cancel, Back or Clear selection.
		plain: "flat",
		// A pale red pill with red words: Delete and Remove, and the confirm in their dialog.
		danger: "flat flat-danger",
	};

	/** While pending, the spinner stands in for the button's own icon. */
	const PENDING = "[&>svg:not(.animate-spin)]:hidden";

	export type ButtonVariant = keyof typeof VARIANTS;

	export type ButtonProps = HTMLButtonAttributes &
		HTMLAnchorAttributes & {
			variant?: ButtonVariant;
			ref?: HTMLElement | null;
			/**
			 * Working on what was pressed: the button is disabled and busy, and a spinner takes
			 * the place of its icon. Its words stay the caller's, such as "Adding…".
			 */
			pending?: boolean;
		};
</script>

<script lang="ts">
	let {
		class: className,
		variant = "default",
		ref = $bindable(null),
		href = undefined,
		type = "button",
		disabled,
		pending = false,
		children,
		...restProps
	}: ButtonProps = $props();
</script>

{#snippet content()}
	{#if pending}<Spinner aria-hidden="true" role="presentation" />{/if}
	{@render children?.()}
{/snippet}

{#if href}
	<a
		bind:this={ref}
		data-slot="button"
		class={cn(BASE, VARIANTS[variant], pending && PENDING, className)}
		href={disabled || pending ? undefined : href}
		aria-disabled={disabled || pending}
		aria-busy={pending || undefined}
		role={disabled || pending ? "link" : undefined}
		tabindex={disabled || pending ? -1 : undefined}
		{...restProps}
	>
		{@render content()}
	</a>
{:else}
	<button
		bind:this={ref}
		data-slot="button"
		class={cn(BASE, VARIANTS[variant], pending && PENDING, className)}
		{type}
		disabled={disabled || pending}
		aria-busy={pending || undefined}
		{...restProps}
	>
		{@render content()}
	</button>
{/if}
