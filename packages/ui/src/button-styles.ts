import { cn } from './utils.js';

// Expanded shadcn-svelte Vega classes. Keep commands independent of styling.
const BASE =
	"focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 rounded-(--control-radius) border border-transparent bg-clip-padding text-sm font-medium focus-visible:ring-3 aria-invalid:ring-3 active:not-aria-[haspopup]:translate-y-px [&_svg:not([class*='size-'])]:size-4 group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0";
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
		'button-raised inline-flex shrink-0 items-center justify-center whitespace-nowrap text-sm font-semibold [&_svg]:size-4',
};
const SIZES = {
	default:
		'h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
	xs: "h-6 gap-1 px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
	sm: 'h-8 gap-1 px-2.5 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5',
	lg: 'h-10 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
	icon: 'size-9',
	'icon-xs': "size-6 [&_svg:not([class*='size-'])]:size-3",
	'icon-sm': 'size-8',
	'icon-lg': 'size-10',
};

export type ButtonSize = keyof typeof SIZES;
export type ButtonVariant = keyof typeof VARIANTS;

export function buttonStyles({
	variant = 'default',
	size = 'default',
}: {
	variant?: ButtonVariant;
	size?: ButtonSize;
} = {}) {
	return cn(
		variant !== 'raised' && BASE,
		VARIANTS[variant],
		SIZES[size],
		'aria-disabled:pointer-events-none aria-disabled:opacity-50',
	);
}
