<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { getDialogLabels } from './dialog-context.js';
	import { cn } from './utils.js';

	const uid = $props.id();
	let {
		id,
		children,
		class: className,
		...props
	}: HTMLAttributes<HTMLElement> = $props();

	const labels = getDialogLabels();
	$effect.pre(() => {
		labels.title = id ?? uid;
		return () => {
			labels.title = undefined;
		};
	});
</script>

<h2
	id={id ?? uid}
	data-slot="dialog-title"
	class={cn('type-heading', className)}
	{...props}
>
	{@render children?.()}
</h2>
