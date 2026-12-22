<!--
	How a pane or a line says it is waiting, has nothing, needs a look, or failed. One look everywhere: a muted
	line with the spinner while loading, a muted line (or a centred title in a whole pane) when empty, a muted
	line with an amber dot when something needs a look, red when it failed.
	`pane` centres it in the space it is given, for an empty screen; without it, it is a line in place.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	import Spinner from './Spinner.svelte';
	import { cn } from './utils.js';

	let {
		kind,
		title,
		pane = false,
		action,
		children,
		class: className,
		...rest
	}: Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> & {
		kind: 'loading' | 'empty' | 'warning' | 'failed';
		/** A short first sentence in the page's text colour; the rest follows muted. */
		title?: string;
		pane?: boolean;
		/** A button offered with it, such as Try again or Add a trip idea. */
		action?: Snippet;
		children?: Snippet;
		/** Layout only: margin, padding, width. */
		class?: string;
	} = $props();
</script>

<div
	data-slot="state"
	data-kind={kind}
	data-pane={pane ? '' : undefined}
	role={kind === 'loading' || kind === 'warning'
		? 'status'
		: kind === 'failed'
			? 'alert'
			: undefined}
	class={cn('state', className)}
	{...rest}
>
	{#if kind === 'loading'}<Spinner
			aria-hidden="true"
			role="presentation"
		/>{/if}
	{#if title || children}
		<p class="state-text">
			{#if title}<span class="state-title">{title}</span>{/if}
			{@render children?.()}
		</p>
	{/if}
	{#if action}<div class="state-action">{@render action()}</div>{/if}
</div>
