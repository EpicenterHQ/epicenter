<script lang="ts" module>
	import { cn } from "./utils.js";
	import { ariaKeyShortcut, isVisibleControl } from "./keyboard.js";
	import Spinner from "./Spinner.svelte";
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";

	/**
	 * Only classes for layout live here. The look (raised, flat, the press,
	 * disabled and the focus ring) comes from `key` and `flat` in `../controls.css`.
	 * One size: every button is 40 high. A button that shows only an icon is
	 * `IconButton`.
	 */
	const BASE = "inline-flex h-(--control-height) shrink-0 items-center justify-center gap-1.5 px-[clamp(0.625rem,calc(var(--control-height)-1.5rem),1rem)] whitespace-nowrap text-sm font-(--control-weight) select-none disabled:pointer-events-none aria-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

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
			 * Working on what was pressed: the button is busy, looks disabled and ignores presses, and
			 * a spinner takes the place of its icon. Its words stay the caller's, such as "Adding…".
			 * It stays focusable (`aria-disabled`, not `disabled`), so a button pressed from the
			 * keyboard keeps focus instead of dropping it to the top of the page.
			 */
			pending?: boolean;
			/**
			 * Keyboard shortcut wired to this button (e.g. `'e'`, `'n'`, `'g n'`, `'⌘K'`, `'Esc'`).
			 * Pressing the key clicks the button; disabled and pending states guard it automatically.
			 */
			shortcut?: string;
		};
</script>

<script lang="ts">
	import { useKeyboard } from "./keyboard.svelte.js";

	let {
		class: className,
		variant = "default",
		ref = $bindable(null),
		href = undefined,
		type = "button",
		disabled,
		pending = false,
		shortcut,
		onclick,
		children,
		...restProps
	}: ButtonProps = $props();

	useKeyboard(
		() =>
			shortcut && {
				[shortcut]: () => {
					if (!isVisibleControl(ref)) return false;
					ref?.click();
				},
			},
	);

	/** While disabled or pending, a press (a click, shortcut, or Enter/Space) does nothing, a form's submit included. */
	function guard(event: MouseEvent) {
		const ariaDisabled = restProps["aria-disabled"] === true || restProps["aria-disabled"] === "true";
		if (disabled || pending || ariaDisabled) {
			event.preventDefault();
			return;
		}
		(onclick as ((event: MouseEvent) => void) | null | undefined)?.(event);
	}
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
		aria-keyshortcuts={restProps["aria-keyshortcuts"] ?? (shortcut ? ariaKeyShortcut(shortcut) : undefined)}
		{...restProps}
		onclick={guard}
	>
		{@render content()}
	</a>
{:else}
	<button
		bind:this={ref}
		data-slot="button"
		class={cn(BASE, VARIANTS[variant], pending && PENDING, className)}
		{type}
		{disabled}
		aria-disabled={(pending && !disabled) || undefined}
		aria-busy={pending || undefined}
		aria-keyshortcuts={restProps["aria-keyshortcuts"] ?? (shortcut ? ariaKeyShortcut(shortcut) : undefined)}
		{...restProps}
		onclick={guard}
	>
		{@render content()}
	</button>
{/if}
