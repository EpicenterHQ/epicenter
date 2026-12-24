<script module lang="ts">
	const classBase = 'group/field flex min-w-0 w-full gap-2';
	const styles = {
		vertical: 'flex-col *:w-full [&>.sr-only]:w-auto',
		horizontal:
			'min-h-10 flex-row flex-wrap items-center gap-x-4 *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:items-start',
		responsive:
			'flex-col *:w-full [&>.sr-only]:w-auto @md/field-group:flex-row @md/field-group:items-center @md/field-group:*:w-auto @md/field-group:*:data-[slot=field-label]:flex-auto @md/field-group:has-[>[data-slot=field-content]]:items-start',
	} as const;
	export type FieldOrientation = keyof typeof styles;
</script>

<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		orientation = 'vertical',
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		ref?: HTMLDivElement | null;
		orientation?: FieldOrientation;
	} = $props();
</script>

<div
	bind:this={ref}
	data-slot="field"
	role="group"
	data-orientation={orientation}
	class={cn(classBase, styles[orientation], className)}
	{...rest}
>
	{@render children?.()}
</div>
