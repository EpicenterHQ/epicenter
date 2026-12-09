<!--
	A heading among a List's rows: Pinned, Your turn, Today. It sits inside the list, so the arrow keys cross
	it and the list stays one Tab stop. `count` follows the words; `action` is one button at its end, such as
	Archive all.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { count, action, children }: {
		count?: number;
		action?: Snippet;
		children?: Snippet;
	} = $props();
</script>

<li data-slot="list-label" class="list-label">
	<h3 class="group-label">{@render children?.()}{#if count !== undefined}<span class="list-label-count">{count}</span>{/if}</h3>
	{@render action?.()}
</li>
