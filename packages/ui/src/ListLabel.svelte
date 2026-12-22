<!--
	A heading among a List's rows: Pinned, Your turn, Today. It sits inside the list, so the arrow keys cross
	it and the list stays one Tab stop. `count` follows the words; `action` is one button at its end, such as
	Archive all, in the same end column as a row's action, so a heading's trash lines up with its rows' icons.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		count,
		action,
		children,
	}: {
		count?: number;
		action?: Snippet;
		children?: Snippet;
	} = $props();
</script>

<li data-slot="list-label" class="list-label">
	<h3 class="group-label">
		{@render children?.()}{#if count !== undefined}<span
				class="list-label-count">{count}</span
			>{/if}
	</h3>
	{#if action}<span class="list-end">{@render action()}</span>{/if}
</li>
