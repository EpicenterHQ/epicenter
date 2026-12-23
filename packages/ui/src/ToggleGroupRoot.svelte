<script lang="ts">
	import { ToggleGroup } from 'bits-ui';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		onValueChange,
		class: className,
		size = 'default',
		variant = 'default',
		spacing = 0,
		orientation = 'horizontal',
		...props
	}: ToggleGroup.RootProps & {
		size?: 'sm' | 'default' | 'lg' | 'stacked';
		variant?: 'default' | 'outline';
		spacing?: number;
	} = $props();

	const inset = $derived(props.type === 'single' && variant === 'default');

	// Bits sends '' when the active item is pressed again. Deliver the current
	// value to both APIs so Mail can return to Senders on a repeat press.
	function select(next: string | string[]) {
		if (next === '' && typeof value === 'string') next = value;
		value = next;
		// The primitive pairs the callback with the value by type.
		onValueChange?.(next as never);
	}
</script>

<ToggleGroup.Root
	{...props}
	bind:ref
	bind:value={
		() => (value ?? (props.type === 'single' ? '' : [])) as never,
		(next) => select(next)
	}
	{orientation}
	data-slot="toggle-group"
	data-variant={inset ? 'inset' : variant}
	data-size={size}
	data-spacing={spacing}
	style="gap: calc(var(--spacing) * {spacing})"
	class={cn(
		'group/toggle-group flex w-fit items-center data-vertical:flex-col data-vertical:items-stretch',
		inset
			? 'inset-group'
			: 'rounded-(--control-radius) data-[spacing=0]:data-[variant=outline]:shadow-xs',
		className,
	)}
/>
