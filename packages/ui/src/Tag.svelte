<!--
	A small filled label: a status word, a count, a highlight such as a price that dropped. Fully round.
	`plain` is muted; `second` is the app's second colour; `warning`, `danger` and `success` mean what they do everywhere.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from './utils.ts';

	let {
		tone = 'plain',
		children,
		class: className,
		...rest
	}: HTMLAttributes<HTMLSpanElement> & {
		tone?: 'plain' | 'second' | 'warning' | 'danger' | 'success';
		children?: Snippet;
	} = $props();
</script>

<span data-slot="tag" data-tone={tone} class={cn('tag', className)} {...rest}>{@render children?.()}</span>
