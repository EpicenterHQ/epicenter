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
		labels.description = id ?? uid;
		return () => {
			labels.description = undefined;
		};
	});
</script>

<p
	id={id ?? uid}
	data-slot="dialog-description"
	class={cn('type-meta', className)}
	{...props}
>
	{@render children?.()}
</p>
