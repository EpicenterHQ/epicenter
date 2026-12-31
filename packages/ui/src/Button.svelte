<script lang="ts" module>
	import type { ButtonVariant, ButtonSize } from './button-styles.js';
	import type { TriggerProps } from './CommandTrigger.svelte';

	export type ButtonProps = TriggerProps & {
		variant?: ButtonVariant;
		size?: Exclude<ButtonSize, `icon${string}`>;
	};
</script>

<script lang="ts">
	import { buttonStyles } from './button-styles.js';
	import CommandTrigger from './CommandTrigger.svelte';
	import Shortcut from './Shortcut.svelte';
	import Spinner from './Spinner.svelte';
	import { cn } from './utils.js';

	let {
		command,
		variant = 'default',
		size = 'default',
		class: className,
		ref = $bindable(null),
		...rest
	}: ButtonProps = $props();
</script>

<CommandTrigger
	data-slot="button"
	data-variant={variant}
	data-size={size}
	{...rest}
	bind:ref
	{command}
	class={cn(buttonStyles({ variant, size }), className)}
>
	{#if command.pending}<Spinner aria-hidden="true" role="presentation" />{/if}
	{command.label}
	{#if command.shortcut}<Shortcut keys={command.shortcut} />{/if}
</CommandTrigger>
