<script lang="ts">
	import { Dialog } from 'bits-ui';

	import Button, {
		type ButtonSize,
		type ButtonVariant,
	} from './NativeButton.svelte';

	let {
		ref = $bindable(null),
		variant = 'secondary',
		size,
		child,
		children,
		...props
	}: Dialog.TriggerProps & {
		variant?: ButtonVariant;
		size?: ButtonSize;
	} = $props();
</script>

<Dialog.Trigger bind:ref data-slot="dialog-trigger" {...props}>
	{#snippet child({ props: button })}
		{#if child}
			{@render child({ props: button })}
		{:else}
			<Button {...button} {variant} {size}>{@render children?.()}</Button>
		{/if}
	{/snippet}
</Dialog.Trigger>
