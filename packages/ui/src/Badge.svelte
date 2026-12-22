<script lang="ts" module>
	const variants = {
		default: 'bg-primary text-primary-foreground [a]:hover:bg-primary/80',
		secondary:
			'bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80',
		destructive:
			'bg-destructive/10 [a]:hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 text-destructive dark:bg-destructive/20',
		outline:
			'border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground',
		ghost: 'hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50',
		link: 'text-primary underline-offset-4 hover:underline',
	} as const;
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		tone,
		variant = tone === 'danger'
			? 'destructive'
			: tone
				? 'secondary'
				: 'default',
		children,
		class: className,
		...rest
	}: HTMLAttributes<HTMLSpanElement> & {
		variant?: keyof typeof variants;
		tone?: 'plain' | 'second' | 'warning' | 'danger' | 'success';
		children?: Snippet;
	} = $props();
</script>

<span
	data-slot="badge"
	data-tone={tone}
	data-variant={variant}
	class={cn(
		'group/badge focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:ring-[3px] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&>svg]:pointer-events-none [&>svg]:size-3!',
		variants[variant],
		tone === 'second' && 'bg-[var(--second)]/15 text-[var(--second)]',
		tone === 'warning' && 'text-foreground bg-[var(--warning)]/15',
		tone === 'success' && 'text-foreground bg-[var(--success)]/15',
		className,
	)}
	{...rest}>{@render children?.()}</span
>
