<!--
	A label over a control, with an optional `hint` under the label and an `error` under the control. The
	control inside, an `Input`, `Textarea` or `RadioGroup` at any depth, takes its id, `aria-invalid` and
	`aria-describedby` from here, so a call site writes no ids. `label` is words, or a snippet for words
	with markup in them. `class` lays the field out.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { setField } from './field-context.ts';
	import State from './State.svelte';
	import { cn } from './utils.ts';

	let {
		label,
		hint,
		error,
		class: className,
		children,
	}: {
		label: string | Snippet;
		hint?: string;
		/** Why what was typed was refused; the control is marked invalid while it is set. */
		error?: string;
		class?: string;
		children: Snippet;
	} = $props();

	const id = $props.id();
	setField({
		id: `${id}-control`,
		labelId: `${id}-label`,
		get describedBy() {
			return [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
		},
		get invalid() {
			return !!error;
		},
	});
</script>

<div class={cn('grid min-w-0 gap-2', className)}>
	<label id="{id}-label" for="{id}-control" class="w-fit text-sm leading-snug font-medium">
		{#if typeof label === 'string'}{label}{:else}{@render label()}{/if}
	</label>
	{#if hint}<p id="{id}-hint" class="type-meta">{hint}</p>{/if}
	{@render children()}
	{#if error}<State kind="failed" id="{id}-error">{error}</State>{/if}
</div>
