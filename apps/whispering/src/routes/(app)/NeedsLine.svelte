<!--
	What dictation still needs, said once on Home under the recorder: what is
	wrong and what still works, with the way to fix it. Nothing shows when
	all is set.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';

	import { getDictation } from '#lib/dictation-view.ts';
	import { showNeed } from '#lib/needs.ts';

	let { skipModel = false }: { skipModel?: boolean } = $props();
	const dictation = getDictation();
	const needs = $derived(
		dictation.needs().filter(({ need }) => !skipModel || need !== 'model'),
	);
</script>

{#each needs as need (need.need)}
	{@const shown = showNeed(need)}
	<p class="flex items-start gap-2 px-1 text-sm">
		<CircleAlertIcon class="text-muted-foreground mt-0.5 size-4 shrink-0" />
		<span class="min-w-0 wrap-anywhere"
			>{shown.problem}
			<a class="font-medium underline underline-offset-2" href={shown.fix.href}
				>{shown.fix.label}</a
			>
		</span>
	</p>
{/each}
