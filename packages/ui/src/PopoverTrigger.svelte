<script lang="ts">
	import { Popover } from 'bits-ui';

	import Button, { type ButtonVariant } from './NativeButton.svelte';

	let {
		ref = $bindable(null),
		variant = 'ghost',
		child,
		children,
		...props
	}: Popover.TriggerProps & {
		variant?: ButtonVariant;
	} = $props();
</script>

<Popover.Trigger bind:ref data-slot="popover-trigger" {...props}>
	{#snippet child({ props: trigger })}
		{#if child}
			{@render child({ props: trigger })}
		{:else}
			<Button {...trigger} {variant}>{@render children?.()}</Button>
		{/if}
	{/snippet}
</Popover.Trigger>
