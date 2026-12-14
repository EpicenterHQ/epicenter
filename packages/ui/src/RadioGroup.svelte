<!--
	A choice of one from a few options, every option in view: a list of rows, or side by side with `row`.
	Each option is the radio and its words, and may add a `description` under them or a `title`. `label`
	names the choice for a screen reader; inside a `Field`, its label names it, and elsewhere a visible
	heading may name it through `aria-labelledby`. Any other attribute, such as `name`, goes on the group.
-->
<script lang="ts">
	import { RadioGroup } from 'bits-ui';
	import { getField } from './field-context.js';
	import { cn } from './utils.js';

	let {
		label,
		options,
		value = $bindable(''),
		row = false,
		class: className,
		...restProps
	}: Omit<RadioGroup.RootProps, 'children' | 'child' | 'value'> & {
		label?: string;
		options: readonly { value: string; label: string; description?: string; title?: string }[];
		value?: string;
		/** Options side by side, wrapping, instead of one under another. */
		row?: boolean;
	} = $props();

	const field = getField();
</script>

<RadioGroup.Root
	bind:value
	{...field?.control}
	aria-label={label}
	aria-labelledby={label ? undefined : field?.labelId}
	class={cn(row ? 'flex flex-wrap gap-x-5' : 'grid', className)}
	{...restProps}
>
	{#each options as option (option.value)}
		<label class="type-body flex min-h-(--control-height) cursor-pointer items-start gap-(--control-gap) py-(--control-inset) [overflow-wrap:anywhere]" title={option.title}>
			<RadioGroup.Item
				value={option.value}
				class="tick relative m-0.5 flex size-5 shrink-0 items-center justify-center"
			>
				{#snippet children({ checked })}
					{#if checked}<span class="size-2 rounded-full bg-current"></span>{/if}
				{/snippet}
			</RadioGroup.Item>
			<span>
				{option.label}
				{#if option.description}<span class="type-meta block">{option.description}</span>{/if}
			</span>
		</label>
	{/each}
</RadioGroup.Root>
