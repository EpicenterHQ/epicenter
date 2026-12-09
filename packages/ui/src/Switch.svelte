<script lang="ts">
	import { Switch as SwitchPrimitive } from 'bits-ui';
	import { cn } from './utils.ts';

	let {
		ref = $bindable(null),
		class: className,
		checked = $bindable(false),
		...restProps
	}: Omit<SwitchPrimitive.RootProps, 'child' | 'children'> = $props();
</script>

<SwitchPrimitive.Root
	bind:ref
	bind:checked
	data-slot="switch"
	class={cn(
		'tick peer group/switch relative inline-flex shrink-0 items-center after:absolute after:-inset-x-3 after:-inset-y-2 h-6 w-11',
		className,
	)}
	{...restProps}
>
	<SwitchPrimitive.Thumb
		data-slot="switch-thumb"
		class="pointer-events-none block rounded-full translate-x-1 size-4 data-[state=checked]:translate-x-6"
	/>
</SwitchPrimitive.Root>
