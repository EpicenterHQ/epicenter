<!--
	What became of a take, as one small grey line under its recording in a
	list: a mark for how it reads, its few words, the reason when there is
	one, and the way to fix it. Where the line above already leads with the
	mark and the words (`reasonOnly`), it is the reason and the fix alone.
	The words come from `showResult`, as the pill's do. Where there is room
	it is an alert (`ResultAlert`).
-->
<script lang="ts">
	import { Button } from '@epicenter/ui/button';
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import type { Shown } from '#lib/take-result.ts';

	let {
		shown,
		reasonOnly = false,
		class: className,
	}: {
		shown: Shown;
		/** Leave out the mark and the label, which the line above has said. */
		reasonOnly?: boolean;
		class?: string;
	} = $props();
</script>

<p
	class={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground', className)}
	role={shown.tone === 'bad' ? 'alert' : 'status'}
>
	{#if reasonOnly}
		{#if shown.detail}<span>{shown.detail}</span>{/if}
	{:else}
		{#if shown.tone === 'busy'}
			<Spinner />
		{:else if shown.tone === 'good'}
			<CircleCheckIcon class="size-3.5 shrink-0 text-success" />
		{:else if shown.tone === 'warn'}
			<TriangleAlertIcon class="size-3.5 shrink-0 text-warning" />
		{:else}
			<CircleAlertIcon class="size-3.5 shrink-0 text-destructive" />
		{/if}
		<span>
			<span class="font-medium text-foreground">{shown.label}{shown.detail ? '.' : ''}</span>
			{shown.detail}
		</span>
	{/if}
	{#if shown.fix}
		<Button variant="link" size="sm" class="h-auto p-0 text-xs" href={shown.fix.href}>{shown.fix.label}</Button>
	{/if}
</p>
