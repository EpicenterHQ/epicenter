<script lang="ts" module>
	import type {
		HTMLAnchorAttributes,
		HTMLButtonAttributes,
	} from 'svelte/elements';

	import type { Command } from './commands.js';
	import { ariaKeyShortcut, isVisibleControl } from './keyboard.js';
	import { isAppHref } from './route.js';
	import { runCommand } from './route.svelte.js';
	import Shortcut from './Shortcut.svelte';
	import Spinner from './Spinner.svelte';
	import { cn } from './utils.js';

	// Expanded shadcn-svelte Vega classes. Keep commands independent of styling.
	const BASE =
		"focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 rounded-md border border-transparent bg-clip-padding text-sm font-medium focus-visible:ring-3 aria-invalid:ring-3 active:not-aria-[haspopup]:translate-y-px [&_svg:not([class*='size-'])]:size-4 group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0";
	const VARIANTS = {
		default: 'bg-primary text-primary-foreground hover:bg-primary/80',
		outline:
			'border-border bg-background hover:bg-muted hover:text-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground shadow-xs',
		secondary:
			'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
		ghost:
			'hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
		destructive:
			'bg-destructive/10 hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/20 text-destructive focus-visible:border-destructive/40 dark:hover:bg-destructive/30',
		link: 'text-primary underline-offset-4 hover:underline',
		raised:
			'inline-flex shrink-0 items-center justify-center whitespace-nowrap text-sm font-semibold [&_svg]:size-4',
	};
	const SIZES = {
		default:
			'h-9 gap-1.5 px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
		xs: "h-6 gap-1 rounded-[min(var(--radius-md),8px)] px-2 text-xs in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
		sm: 'h-8 gap-1 rounded-[min(var(--radius-md),10px)] px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5',
		lg: 'h-10 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
		icon: 'size-9',
		'icon-xs':
			"size-6 rounded-[min(var(--radius-md),8px)] in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
		'icon-sm':
			'size-8 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-md',
		'icon-lg': 'size-10',
	};

	/** While pending, the spinner stands in for the button's own icon. */
	const PENDING = '[&>svg:not(.animate-spin)]:hidden';

	/** Fetch another page in a List, Feed or Thread. */
	export type Load = { label?: string; busy?: boolean; onclick: () => void };

	export type ButtonSize = keyof typeof SIZES;
	export type ButtonVariant = keyof typeof VARIANTS;

	export type ButtonProps = Omit<HTMLButtonAttributes, 'command'> &
		HTMLAnchorAttributes & {
			/** A screen command presents its shortcut here. useCommands owns the binding. */
			command?: Command | HTMLButtonAttributes['command'];
			/** Icon buttons, rows and Back place their hints elsewhere or omit them. */
			showShortcut?: boolean;
			variant?: ButtonVariant;
			size?: ButtonSize;
			shape?: 'pill';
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
	export function buttonState({
		command: supplied,
		shortcut,
		disabled,
		pending,
	}: Pick<ButtonProps, 'command' | 'shortcut' | 'disabled' | 'pending'>) {
		const command =
			supplied && typeof supplied === 'object' ? supplied : undefined;
		return {
			command,
			disabled:
				disabled ||
				command?.disabled ||
				(command?.href !== undefined && !isAppHref(command.href)),
			pending: pending || command?.pending,
			hint: command ? command.shortcut : shortcut,
		};
	}
</script>

<script lang="ts">
	import { useKeyboard } from './keyboard.svelte.js';

	let {
		class: className,
		variant = 'default',
		size = 'default',
		shape,
		ref = $bindable(null),
		href: explicitHref = undefined,
		type = 'button',
		command: supplied,
		showShortcut = true,
		disabled: disabledProp,
		pending: pendingProp,
		shortcut,
		onclick,
		children,
		...restProps
	}: ButtonProps = $props();

	const { command, disabled, pending, hint } = $derived(
		buttonState({
			command: supplied,
			shortcut,
			disabled: disabledProp,
			pending: pendingProp,
		}),
	);
	const href = $derived(command?.href ?? explicitHref);
	const attributes = $derived({
		'data-slot': 'button',
		'data-variant': variant,
		'data-size': size,
		class: cn(
			variant !== 'raised' && BASE,
			VARIANTS[variant],
			SIZES[size],
			shape === 'pill' && 'rounded-full px-4',
			'aria-disabled:pointer-events-none aria-disabled:opacity-50',
			pending && PENDING,
			className,
		),
		'aria-busy': pending || undefined,
		...restProps,
		'aria-keyshortcuts':
			restProps['aria-keyshortcuts'] ??
			(hint ? ariaKeyShortcut(hint) : undefined),
		onclick: guard,
	});

	useKeyboard(
		() =>
			!command &&
			shortcut && {
				[shortcut]: () => {
					if (!isVisibleControl(ref)) return false;
					ref?.click();
				},
			},
		{
			describe: () => {
				if (!ref || !isVisibleControl(ref)) return;
				if (disabled || pending || ref.matches('[aria-disabled="true"]'))
					return false;
				const label =
					ref.getAttribute('aria-label') ||
					ref.querySelector('.row-title')?.textContent;
				if (label) return label.trim();
				const copy = ref.cloneNode(true) as HTMLElement;
				for (const hint of copy.querySelectorAll('[aria-hidden="true"]'))
					hint.remove();
				return copy.textContent?.trim();
			},
		},
	);

	/** While disabled or pending, a press (a click, shortcut, or Enter/Space) does nothing, a form's submit included. */
	function guard(event: MouseEvent) {
		const ariaDisabled =
			restProps['aria-disabled'] === true ||
			restProps['aria-disabled'] === 'true';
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
		role={disabled || pending ? 'link' : undefined}
		tabindex={disabled || pending ? -1 : undefined}
		{...attributes}
	>
		{@render content()}
	</a>
{:else}
	<button
		bind:this={ref}
		{type}
		command={typeof supplied === 'string' ? supplied : undefined}
		{disabled}
		aria-disabled={(pending && !disabled) || undefined}
		{...attributes}
	>
		{@render content()}
	</button>
{/if}
