<!--
	One setting in a `SettingsSection`: what it is on the left, with a line
	under it when one helps, and its control on the right. On a narrow
	window a wide control drops under its label.
-->
<script lang="ts">
	import { Label } from '@epicenter/ui';
	import type { Snippet } from 'svelte';

	let {
		label,
		description,
		for: htmlFor,
		error,
		children,
	}: {
		label: string;
		description?: string | Snippet;
		/** The id of the control the label names. */
		for?: string;
		/** What is wrong with the value, under the label. */
		error?: string;
		/** The control. */
		children?: Snippet;
	} = $props();
</script>

<div
	class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3.5"
>
	<div class="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
		<Label for={htmlFor}>{label}</Label>
		{#if typeof description === 'string'}
			<p class="text-muted-foreground text-sm">{description}</p>
		{:else if description}
			<p class="text-muted-foreground text-sm">{@render description()}</p>
		{/if}
		{#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
	</div>
	{#if children}<div
			class="flex max-w-full min-w-0 flex-wrap items-center gap-2"
		>
			{@render children()}
		</div>{/if}
</div>
