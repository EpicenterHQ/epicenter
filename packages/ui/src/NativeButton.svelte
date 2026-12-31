<!-- Internal styling for native submit controls and Bits UI triggers, which own their activation. -->
<script lang="ts" module>
	export type { ButtonSize, ButtonVariant } from './button-styles.js';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	import type { ButtonSize, ButtonVariant } from './button-styles.js';
</script>

<script lang="ts">
	import { buttonStyles } from './button-styles.js';
	import Spinner from './Spinner.svelte';
	import { cn } from './utils.js';

	let {
		variant = 'default',
		size = 'default',
		type = 'button',
		class: className,
		ref = $bindable(null),
		pending,
		onclick,
		children,
		...rest
	}: HTMLButtonAttributes & {
		variant?: ButtonVariant;
		size?: ButtonSize;
		ref?: HTMLElement | null;
		pending?: boolean;
	} = $props();
</script>

<button
	data-slot="button"
	data-variant={variant}
	data-size={size}
	{...rest}
	{type}
	bind:this={ref}
	class={cn(buttonStyles({ variant, size }), className)}
	aria-busy={pending || undefined}
	aria-disabled={pending || rest['aria-disabled']}
	onclick={(event) => {
		if (
			pending ||
			rest['aria-disabled'] === true ||
			rest['aria-disabled'] === 'true'
		)
			event.preventDefault();
		else onclick?.(event);
	}}
>
	{#if pending}<Spinner aria-hidden="true" role="presentation" />{/if}
	{@render children?.()}
</button>
