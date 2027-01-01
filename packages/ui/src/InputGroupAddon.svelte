<script module lang="ts">
	const variants = {
		'inline-start':
			'pl-2 has-[>a]:-ml-1 has-[>button]:-ml-1 has-[>kbd]:ml-[-0.15rem] order-first',
		'inline-end':
			'pr-2 has-[>a]:-mr-1 has-[>button]:-mr-1 has-[>kbd]:mr-[-0.15rem] order-last',
		'block-start':
			'px-2.5 pt-2 group-has-[>input]/input-group:pt-2 [.border-b]:pb-2 order-first w-full justify-start',
		'block-end':
			'px-2.5 pb-2 group-has-[>input]/input-group:pb-2 [.border-t]:pt-2 order-last w-full justify-start',
	} as const;
	export type InputGroupAddonAlign = keyof typeof variants;
</script>

<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn, type WithElementRef } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		align = 'inline-start',
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>, HTMLDivElement> & {
		align?: InputGroupAddonAlign;
	} = $props();
</script>

<div
	bind:this={ref}
	role="group"
	data-slot="input-group-addon"
	data-align={align}
	class={cn(
		"text-muted-foreground flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium select-none group-data-[disabled=true]/input-group:opacity-50 [&>kbd]:rounded-[calc(var(--radius)-5px)] [&>svg:not([class*='size-'])]:size-4",
		variants[align],
		className,
	)}
	onclick={(e) => {
		if ((e.target as HTMLElement).closest('button, a')) {
			return;
		}
		e.currentTarget.parentElement
			?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
			?.focus();
	}}
	{...restProps}
>
	{@render children?.()}
</div>
