<!--
	What became of a take, as one small grey line under its recording in a
	list: a mark for how it reads, its few words, the reason when there is
	one, and the way to fix it. The words come from `showResult`, as the
	pill's do. Where there is room it is an alert (`ResultAlert`).
-->
<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import type { Shown } from '#lib/take-result.ts';

	let { shown, class: className }: { shown: Shown; class?: string } = $props();
</script>

<p
	class={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground', className)}
	role={shown.tone === 'bad' ? 'alert' : 'status'}
>
	{#if shown.tone === 'busy'}
		<Spinner />
	{:else if shown.tone === 'good'}
		<CircleCheckIcon class="size-4 shrink-0 text-green-600 dark:text-green-400" />
	{:else}
		<CircleAlertIcon
			class={cn(
				'size-4 shrink-0',
				shown.tone === 'bad' && 'text-destructive',
				shown.tone === 'warn' && 'text-amber-600 dark:text-amber-400',
			)}
		/>
	{/if}
	<span>{shown.label}{shown.detail ? `: ${shown.detail}` : ''}</span>
	{#if shown.fix}
		<Button variant="link" size="sm" class="h-auto p-0 text-xs" href={shown.fix.href}>{shown.fix.label}</Button>
	{/if}
</p>
