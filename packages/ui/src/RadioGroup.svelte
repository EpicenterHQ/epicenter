<!--
	A choice of one from a few options, every option in view: a list of rows, or side by side with `row`.
	Each option is the radio and its words, and may add a `description` under them or a `title`. `label`
	names the choice for a screen reader; inside a `Field`, its label names it, and elsewhere a visible
	heading may name it through `aria-labelledby`. Any other attribute, such as `name`, goes on the group.
-->
<script lang="ts">
	import CircleIcon from '@lucide/svelte/icons/circle';
	import { RadioGroup } from 'bits-ui';
	import { fieldAttributes, getField } from './field-context.js';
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

<RadioGroup.Root data-slot="radio-group"
	bind:value
	aria-label={label}
	class={cn(row ? 'flex flex-wrap gap-3' : 'grid gap-3 w-full', className)}
	{...restProps}
	{...fieldAttributes(field, restProps)}
>
	{#each options as option (option.value)}
		<label class="type-body flex min-h-(--row-height) cursor-pointer items-start gap-(--control-gap) py-(--row-inset) [overflow-wrap:anywhere]" title={option.title}>
			<span class="flex h-[1lh] shrink-0 items-center">
				<RadioGroup.Item
					value={option.value}
					data-slot="radio-group-item"
					class="border-input dark:bg-input/30 data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary data-checked:border-primary aria-invalid:aria-checked:border-primary aria-invalid:border-destructive focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 dark:aria-invalid:border-destructive/50 flex size-4 rounded-full focus-visible:ring-3 aria-invalid:ring-3 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input group-has-[:focus-visible]/field-label:data-checked:border-primary group/radio-group-item peer relative aspect-square shrink-0 border outline-none after:absolute after:-inset-x-3 after:-inset-y-2 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{#snippet children({ checked })}
						<span data-slot="radio-group-indicator" class="flex size-4 items-center justify-center">
							{#if checked}<CircleIcon aria-hidden="true" class="bg-primary-foreground absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full" />{/if}
						</span>
					{/snippet}
				</RadioGroup.Item>
			</span>
			<span>
				{option.label}
				{#if option.description}<span class="type-meta block">{option.description}</span>{/if}
			</span>
		</label>
	{/each}
</RadioGroup.Root>
