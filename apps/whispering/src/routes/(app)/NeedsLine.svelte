<!--
	What dictation still needs, said once on Home under the recorder: what is
	wrong and what still works, with the way to fix it. Nothing shows when
	all is set.
-->
<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { getDictation } from '#lib/dictation-view.ts';
	import { showNeed } from '#lib/needs.ts';

	const dictation = getDictation();
</script>

{#each dictation.needs() as need (need.need)}
	{@const shown = showNeed(need)}
	<p class="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm">
		<CircleAlertIcon class="size-4 shrink-0 text-destructive" />
		<span>{shown.problem}</span>
		<Button variant="link" size="sm" class="h-auto p-0" href={shown.fix.href}>{shown.fix.label}</Button>
	</p>
{/each}
