<script lang="ts" module>
	import type { Snippet } from 'svelte';

	import type { ButtonProps } from './Button.svelte';
	export type IconButtonProps = Omit<ButtonProps, 'aria-label'> & {
		children: Snippet;
	};
</script>

<script lang="ts">
	import { mergeProps } from 'bits-ui';

	import { buttonStyles } from './button-styles.js';
	import { isCommandAvailable } from './commands.js';
	import CommandTrigger from './CommandTrigger.svelte';
	import Shortcut from './Shortcut.svelte';
	import Spinner from './Spinner.svelte';
	import * as Tooltip from './tooltip.js';
	import { cn } from './utils.js';

	let {
		command,
		variant = 'ghost',
		size = 'default',
		ref = $bindable(null),
		children,
		...rest
	}: IconButtonProps = $props();
	const iconSize = $derived(
		size === 'default' ? 'icon' : (`icon-${size}` as const),
	);
</script>

<Tooltip.Provider delayDuration={300} skipDelayDuration={150}>
	<Tooltip.Root>
		<Tooltip.Trigger disabled={!isCommandAvailable(command)}>
			{#snippet child({ props })}
				{@const merged = mergeProps(props, rest)}
				<CommandTrigger
					data-slot="button"
					data-variant={variant}
					data-size={iconSize}
					{...merged}
					{command}
					bind:ref
					aria-label={command.label}
					class={cn(
						buttonStyles({ variant, size: iconSize }),
						'icon-button',
						merged.class,
					)}
				>
					{#if command.pending}<Spinner
							aria-hidden="true"
							role="presentation"
						/>{:else}{@render children()}{/if}
				</CommandTrigger>
			{/snippet}
		</Tooltip.Trigger>
		<Tooltip.Content side="top">
			{command.label}
			{#if command.shortcut}<Shortcut keys={command.shortcut} />{/if}
		</Tooltip.Content>
	</Tooltip.Root>
</Tooltip.Provider>
