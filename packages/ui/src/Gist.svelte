<!--
	What a conversation is about, in a line, at the top of its Thread: the summary an agent prepared.
	`label` names it; the words are the children.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { label = 'Gist', children }: { label?: string; children?: Snippet } =
		$props();
</script>

<p data-slot="gist" class="gist">
	<span class="group-label">{label}</span>
	{@render children?.()}
</p>
