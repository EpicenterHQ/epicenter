<script lang="ts">
	import { Input } from '@epicenter/ui';
	import { cn } from "../utils.js";
	import type { ComponentProps } from "svelte";

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		...props
	}: Omit<ComponentProps<typeof Input>, "ref"> & { ref?: HTMLElement | null } = $props();
</script>

<Input
	bind:ref={() => ref as HTMLInputElement | null, (node) => (ref = node)}
	data-slot="input-group-control"
	class={cn("rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent flex-1", className)}
	bind:value
	{...props}
/>
