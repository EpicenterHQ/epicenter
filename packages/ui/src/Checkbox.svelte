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
			'tick peer relative choice-box flex shrink-0 items-center justify-center after:absolute after:-inset-x-3 after:-inset-y-(--choice-extension)',
			boxClass,
		)}
		bind:checked
		bind:indeterminate
		{...restProps}
	>
		{#snippet children({ checked, indeterminate })}
			<div
				data-slot="checkbox-indicator"
				class="grid place-content-center text-current transition-[translate] duration-75 [&>svg]:size-3.5 [&>svg]:stroke-3"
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
