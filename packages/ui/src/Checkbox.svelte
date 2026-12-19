<!--
	A tick box. Given `label`, it is the box and its words, pressable as one, with an optional
	`description` under them, drawn as a RadioGroup option is. Without one it is the bare box,
	as a list row's `start` holds it, and is named by `aria-label`. `class` lays out the whole.
-->
<script lang="ts">
	import { Checkbox as CheckboxPrimitive } from 'bits-ui';
	import CheckIcon from '@lucide/svelte/icons/check';
	import MinusIcon from '@lucide/svelte/icons/minus';
	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		checked = $bindable(false),
		indeterminate = $bindable(false),
		label,
		description,
		class: className,
		...restProps
	}: Omit<CheckboxPrimitive.RootProps, 'child' | 'children'> & {
		/** The words beside the box; pressing them presses the box. */
		label?: string;
		/** A quieter line under the words. */
		description?: string;
	} = $props();
</script>

{#snippet box(boxClass?: CheckboxPrimitive.RootProps["class"])}
	<CheckboxPrimitive.Root
		bind:ref
		data-slot="checkbox"
		class={cn(
			"border-input dark:bg-input/30 data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary data-checked:border-primary aria-invalid:aria-checked:border-primary aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 flex size-4 items-center justify-center rounded-[4px] border shadow-xs transition-shadow group-has-disabled/field:opacity-50 focus-visible:ring-3 aria-invalid:ring-3 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input group-has-[:focus-visible]/field-label:data-checked:border-primary peer relative shrink-0 outline-none after:absolute after:-inset-x-3 after:-inset-y-2 disabled:cursor-not-allowed disabled:opacity-50",
			boxClass,
		)}
		bind:checked
		bind:indeterminate
		{...restProps}
	>
		{#snippet children({ checked, indeterminate })}
			<div
				data-slot="checkbox-indicator"
				class="[&>svg]:size-3.5 grid place-content-center text-current transition-none"
			>
				{#if checked}
					<CheckIcon />
				{:else if indeterminate}
					<MinusIcon />
				{/if}
			</div>
		{/snippet}
	</CheckboxPrimitive.Root>
{/snippet}

{#if label === undefined}
	{@render box(className)}
{:else}
	<label class={cn('type-body flex min-h-(--control-height) cursor-pointer items-start gap-(--control-gap) py-(--control-inset) [overflow-wrap:anywhere]', className)}>
		{@render box()}
		<span>
			{label}
			{#if description}<span class="type-meta block">{description}</span>{/if}
		</span>
	</label>
{/if}
