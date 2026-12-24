<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	import { cn } from './utils.js';

	let {
		ref = $bindable(null),
		class: className,
		errors,
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		ref?: HTMLDivElement | null;
		errors?: Array<{ message?: string } | undefined>;
	} = $props();

	const messages = $derived(
		errors?.flatMap((error) => (error?.message ? [error.message] : [])) ?? [],
	);
</script>

{#if children || messages.length}
	<div
		bind:this={ref}
		data-slot="field-error"
		role="alert"
		class={cn('text-destructive text-sm font-normal', className)}
		{...rest}
	>
		{#if children}
			{@render children()}
		{:else if messages.length === 1}
			{messages[0]}
		{:else}
			<ul class="ms-4 grid list-disc gap-1">
				{#each messages as message, i (i)}
					<li>{message}</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
