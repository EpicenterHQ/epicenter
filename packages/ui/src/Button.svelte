<script lang="ts" module>
	import { cn } from "./utils.js";
	import { ariaKeyShortcut, isVisibleControl } from "./keyboard.js";
	import type { Command } from "./commands.js";
	import { isAppHref } from "./route.js";
	import { runCommand } from "./route.svelte.js";
	import Shortcut from "./Shortcut.svelte";
	import Spinner from "./Spinner.svelte";
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";

	// Both appearances share the same variants and state rules in controls.css.
	const BASE = "inline-flex h-(--control-height) shrink-0 items-center justify-center gap-(--icon-gap) px-(--button-padding) whitespace-nowrap text-sm font-(--control-weight) select-none disabled:pointer-events-none aria-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

	const VARIANTS = {
		// The one action that matters most on a screen. Never a destructive one.
		default: "key",
		raised: "key raised",
		// Tinted: the everyday button.
		secondary: "flat flat-tint",
		// Bare: recedes, such as Cancel, Back or Clear selection.
		ghost: "flat",
		// Pale red with red words: Delete and Remove, and the confirm in their dialog.
		destructive: "flat flat-danger",
	};

	/** While pending, the spinner stands in for the button's own icon. */
	const PENDING = "[&>svg:not(.animate-spin)]:hidden";

	/** Fetch another page in a List, Feed or Thread. */
	export type Load = { label?: string; busy?: boolean; onclick: () => void };

	export type ButtonVariant = keyof typeof VARIANTS;

	export type ButtonProps = Omit<HTMLButtonAttributes, "command"> &
		HTMLAnchorAttributes & {
			/** A screen command presents its shortcut here. useCommands owns the binding. */
			command?: Command | HTMLButtonAttributes["command"];
			/** Icon buttons, rows and Back place their hints elsewhere or omit them. */
			showShortcut?: boolean;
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

	/** A command owns its shortcut. Local state may also block a press. */
	export function buttonState({ command: supplied, shortcut, disabled, pending }: Pick<ButtonProps, "command" | "shortcut" | "disabled" | "pending">) {
		const command = supplied && typeof supplied === "object" ? supplied : undefined;
		return {
			command,
			disabled: disabled || command?.disabled || (command?.href !== undefined && !isAppHref(command.href)),
			pending: pending || command?.pending,
			hint: command ? command.shortcut : shortcut,
		};
	}
</script>

<script lang="ts">
	import { useKeyboard } from "./keyboard.svelte.js";

	let {
		class: className,
		variant = "default",
		ref = $bindable(null),
		href: explicitHref = undefined,
		type = "button",
		command: supplied,
		showShortcut = true,
		disabled: disabledProp,
		pending: pendingProp,
		shortcut,
		onclick,
		children,
		...restProps
	}: ButtonProps = $props();

	const { command, disabled, pending, hint } = $derived(buttonState({
		command: supplied, shortcut, disabled: disabledProp, pending: pendingProp,
	}));
	const href = $derived(command?.href ?? explicitHref);
	const attributes = $derived({
		"data-slot": "button",
		"data-variant": variant,
		class: cn(BASE, VARIANTS[variant], pending && PENDING, className),
		"aria-busy": pending || undefined,
		...restProps,
		"aria-keyshortcuts": restProps["aria-keyshortcuts"] ?? (hint ? ariaKeyShortcut(hint) : undefined),
		onclick: guard,
	});

	useKeyboard(
		() =>
			!command && shortcut && {
				[shortcut]: () => {
					if (!isVisibleControl(ref)) return false;
					ref?.click();
				},
			},
		{ describe: () => {
			if (!ref || !isVisibleControl(ref)) return;
			if (disabled || pending || ref.matches('[aria-disabled="true"]')) return false;
			const label = ref.getAttribute('aria-label') || ref.querySelector('.row-title')?.textContent;
			if (label) return label.trim();
			const copy = ref.cloneNode(true) as HTMLElement;
			for (const hint of copy.querySelectorAll('[aria-hidden="true"]')) hint.remove();
			return copy.textContent?.trim();
		} },
	);

	/** While disabled or pending, a press (a click, shortcut, or Enter/Space) does nothing, a form's submit included. */
	function guard(event: MouseEvent) {
		const ariaDisabled = restProps["aria-disabled"] === true || restProps["aria-disabled"] === "true";
		if (disabled || pending || ariaDisabled) {
			event.preventDefault();
			return;
		}
		// The router handles ordinary link clicks. The browser owns modified clicks.
		if (command && command.href === undefined) {
			event.preventDefault();
			runCommand(command);
			return;
		}
		(onclick as ((event: MouseEvent) => void) | null | undefined)?.(event);
	}
</script>

{#snippet content()}
	{#if pending}<Spinner aria-hidden="true" role="presentation" />{/if}
	{#if children}{@render children()}{:else if command}{command.label}{/if}
	{#if showShortcut && hint && !pending}<Shortcut keys={hint} />{/if}
{/snippet}

{#if href}
	<a
		bind:this={ref}
		href={disabled || pending ? undefined : href}
		aria-disabled={disabled || pending}
		role={disabled || pending ? "link" : undefined}
		tabindex={disabled || pending ? -1 : undefined}
		{...attributes}
	>
		{@render content()}
	</a>
{:else}
	<button
		bind:this={ref}
		{type}
		command={typeof supplied === "string" ? supplied : undefined}
		{disabled}
		aria-disabled={(pending && !disabled) || undefined}
		{...attributes}
	>
		{@render content()}
	</button>
{/if}
