<!--
	What became of a press or a recording, as an alert: its few words as the title, the
	reason under them, and the fix and Dismiss at its end. The words are
	neutral and the icon alone says how it reads (`ToneIcon`), as on the
	pill. The words come from `showResult`, as the pill's do.
-->
<script lang="ts">
	import { buttonStyles, cn, IconButton } from '@epicenter/ui';
	import XIcon from '@lucide/svelte/icons/x';

	import type { Shown } from '#lib/result.ts';

	import ToneIcon from '../ToneIcon.svelte';

	let {
		shown,
		ondismiss,
		banner = false,
	}: {
		shown: Shown;
		/** Offer Dismiss, and run this when it is pressed. */
		ondismiss?: () => void;
		/** A strip across the top of the window, flush under the title bar, and shorter. */
		banner?: boolean;
	} = $props();

	/** Whether there is a fix or Dismiss to hold at the end. */
	const acts = $derived(shown.fix !== undefined || ondismiss !== undefined);
</script>

<div
	role={shown.tone === 'bad' ? 'alert' : 'status'}
	class={cn(
		'bg-card text-card-foreground grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 px-4 text-left text-sm',
		acts && 'grid-cols-[auto_minmax(0,1fr)_auto] pr-3',
		banner ? 'border-b py-2' : 'rounded-lg border py-3',
	)}
>
	<ToneIcon tone={shown.tone} class="row-span-2 size-4 self-center" />
	<div class="col-start-2 font-medium">{shown.label}</div>
	{#if shown.detail}
		<div
			class={cn(
				'text-muted-foreground col-start-2',
				banner ? 'truncate' : 'text-balance md:text-pretty',
			)}
			title={banner ? shown.detail : undefined}
		>
			{shown.detail}
		</div>
	{/if}
	{#if acts}
		<div
			class="col-start-3 row-span-2 row-start-1 flex items-center gap-1 self-center"
		>
			{#if shown.fix}
				<a class={buttonStyles({ variant: 'outline' })} href={shown.fix.href}>
					{shown.fix.label}
				</a>
			{/if}
			{#if ondismiss}
				<IconButton command={{ label: 'Dismiss', run: ondismiss }}>
					<XIcon />
				</IconButton>
			{/if}
		</div>
	{/if}
</div>
