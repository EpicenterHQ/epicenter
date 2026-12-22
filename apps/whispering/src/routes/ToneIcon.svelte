<!--
	How a result reads, as one mark, the same on the pill and in the main
	window: a spinner while under way, a check when it went as asked, a
	filled triangle for a warning and a filled circle for a step that
	failed. The filled shapes read at 14px, where an outline thins away;
	their "!" is cut out in `--card`, so set that where the surface behind
	is another colour. Give it a `size-*`; an alert sizes it itself.

	`outline` draws the warning and the failure as outlines instead, for a
	place where the words beside the mark already say what is wrong and the
	mark should not shout: a Recordings row, and the notice in an opened
	recording.
-->
<script lang="ts">
	import { cn, Spinner } from '@epicenter/ui';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	import type { Shown } from '#lib/result.ts';

	let {
		tone,
		outline = false,
		class: className,
	}: { tone: Shown['tone']; outline?: boolean; class?: string } = $props();
</script>

{#if tone === 'busy'}
	<Spinner class={className} />
{:else if tone === 'good'}
	<CheckIcon class={cn('text-success shrink-0', className)} />
{:else if outline}
	{@const Icon = tone === 'warn' ? TriangleAlertIcon : CircleAlertIcon}
	<Icon
		aria-hidden="true"
		class={cn(
			'shrink-0',
			tone === 'warn' ? 'text-warning' : 'text-destructive',
			className,
		)}
	/>
{:else}
	<svg
		viewBox="0 0 16 16"
		aria-hidden="true"
		class={cn(
			'shrink-0',
			tone === 'warn' ? 'text-warning' : 'text-destructive',
			className,
		)}
	>
		{#if tone === 'warn'}
			<path
				d="M6.6 1.6a1.6 1.6 0 0 1 2.8 0l6.1 10.9A1.6 1.6 0 0 1 14.1 15H1.9a1.6 1.6 0 0 1-1.4-2.5z"
				fill="currentColor"
			/>
			<rect x="7.1" y="5" width="1.8" height="5" rx=".9" fill="var(--card)" />
			<circle cx="8" cy="12.2" r="1.05" fill="var(--card)" />
		{:else}
			<circle cx="8" cy="8" r="8" fill="currentColor" />
			<rect
				x="7.1"
				y="3.6"
				width="1.8"
				height="5.6"
				rx=".9"
				fill="var(--card)"
			/>
			<circle cx="8" cy="11.6" r="1.05" fill="var(--card)" />
		{/if}
	</svg>
{/if}
