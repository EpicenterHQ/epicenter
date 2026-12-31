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
	import type { ComponentProps } from 'svelte';

	import Button from './NativeButton.svelte';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		type = 'button',
		variant = 'ghost',
		size = 'xs',
		...restProps
	}: Omit<ComponentProps<typeof Button>, 'href' | 'size'> & {
		size?: InputGroupButtonSize;
	} = $props();
</script>

<Button
	bind:ref
	{type}
	{size}
	{variant}
	class={cn(
		'flex items-center gap-2 text-sm shadow-none',
		variants[size],
		className,
	)}
	{...restProps}
>
	{@render children?.()}
</Button>
