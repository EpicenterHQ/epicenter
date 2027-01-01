<script module lang="ts">
	const variants = {
		xs: "h-6 gap-1 rounded-[calc(var(--radius)-5px)] px-1.5 [&>svg:not([class*='size-'])]:size-3.5",
		sm: '',
		'icon-xs': 'size-6 rounded-[calc(var(--radius)-5px)] p-0 has-[>svg]:p-0',
		'icon-sm': 'size-8 p-0 has-[>svg]:p-0',
	} as const;
	export type InputGroupButtonSize = keyof typeof variants;
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	import Button, { type ButtonProps } from './Button.svelte';
	import IconButton from './IconButton.svelte';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		variant = 'ghost',
		size = 'xs',
		...rest
	}: Omit<ButtonProps, 'size'> &
		(
			| { size?: 'xs' | 'sm'; children?: never }
			| { size: 'icon-xs' | 'icon-sm'; children: Snippet; 'aria-label'?: never }
		) = $props();

	const classes = $derived(
		cn(
			'flex items-center gap-2 text-sm shadow-none',
			variants[size],
			className,
		),
	);
</script>

{#if size === 'icon-xs' || size === 'icon-sm'}
	<IconButton
		{...rest}
		bind:ref
		{variant}
		size={size === 'icon-xs' ? 'xs' : 'sm'}
		class={classes}
	>
		{@render children?.()}
	</IconButton>
{:else}
	<Button {...rest} bind:ref {variant} {size} class={classes} />
{/if}
