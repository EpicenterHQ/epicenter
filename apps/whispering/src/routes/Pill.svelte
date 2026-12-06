<!--
	The pill as it is drawn, from what it is given: the take under way, the
	words for what became of the last one (`showResult`), and the
	microphone's level. It reads nothing live and sends nothing, so the
	pill's window (`pill/+page.svelte`) and the development page of every
	state draw the same thing.

	It is dark glass in either theme, because it floats over whatever app is
	in front and must read on all of them. Stop is always the rightmost
	button, so the hand learns one place; Cancel sits left of it, grey where
	Stop is red. Both are plain round buttons with no tooltip, which the
	pill's small window could not hold.
-->
<script lang="ts">
	import { Spinner } from '#lib/components/ui/spinner/index.ts';
	import { cn } from '#lib/components/ui/utils.ts';
	import SquareIcon from '@lucide/svelte/icons/square';
	import XIcon from '@lucide/svelte/icons/x';
	import type { Microphone } from '#lib/bindings.gen.ts';
	import type { Shown } from '#lib/take-result.ts';
	import Elapsed from './Elapsed.svelte';
	import LevelMeter from './LevelMeter.svelte';
	import ToneIcon from './ToneIcon.svelte';

	let {
		take,
		shown,
		onopen,
		onpress,
	}: {
		take: Microphone;
		/** What became of the latest take, shown while no take is under way. */
		shown?: Shown;
		/** The pill was clicked. */
		onopen?: () => void;
		/** Cancel or Stop was pressed. Stop never starts a take, so a late click does nothing. */
		onpress?: (press: 'cancel' | 'stop') => void;
	} = $props();

	const BUTTON =
		'flex size-6 shrink-0 items-center justify-center rounded-full transition duration-150 hover:scale-110 active:scale-95 motion-reduce:transition-none';

	/** The pill is as wide as its words, except while there is a level to show. */
	const wide = $derived(take.kind === 'listening');
	/** Whether the take recording now has sent only silence. */
	const silent = $derived(take.kind === 'listening' && take.silent);
	const failed = $derived(take.kind === 'idle' && shown?.tone === 'bad');
</script>

<div
	class={cn(
		// Dark in either theme, so the tokens inside are the dark ones, and the
		// "!" in a mark is cut out in the pill's own dark.
		'dark [--card:#171717] flex h-10 max-w-64 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-medium text-white/90 backdrop-blur-md select-none',
		failed ? 'border-red-500/50 bg-red-950/90' : 'border-white/10 bg-neutral-950/85',
		wide ? 'w-56' : 'w-fit pr-3.5',
	)}
	role="status"
>
	<button
		type="button"
		class="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left"
		aria-label={silent ? 'Open microphone settings' : 'Open Whispering'}
		onclick={onopen}
	>
		{#if take.kind === 'listening'}
			<Elapsed since={take.startedAt} class="shrink-0 pl-1 tabular-nums" />
			{#if silent}
				<span class="min-w-0 flex-1 truncate text-red-300">No sound</span>
			{:else}
				<LevelMeter level={take.level} class="h-5 flex-1 text-white/80" />
			{/if}
			{#if take.trigger === 'hold'}
				<span class="shrink-0 text-xs text-white/60">Release</span>
			{/if}
		{:else if take.kind !== 'idle'}
			<Spinner class="text-white/70" />
			<span>{take.kind === 'opening' ? 'Starting' : 'Saving'}</span>
		{:else if shown}
			<ToneIcon tone={shown.tone} class={shown.tone === 'busy' ? 'text-white/70' : 'size-4'} />
			<span class="flex min-w-0 flex-col leading-tight">
				<span class="truncate">{shown.label}</span>
				{#if shown.detail}
					<span class="truncate text-[11px] font-normal text-white/60">{shown.detail}</span>
				{/if}
			</span>
		{/if}
	</button>

	{#if take.kind === 'listening' && take.trigger === 'toggle'}
		<button
			type="button"
			class={cn(BUTTON, 'bg-white/10 hover:bg-white/20 hover:text-white')}
			aria-label="Cancel"
			onclick={() => onpress?.('cancel')}
		>
			<XIcon class="size-4" />
		</button>
		<button
			type="button"
			class={cn(BUTTON, 'bg-red-500/60 text-white hover:bg-red-500/80')}
			aria-label="Stop"
			onclick={() => onpress?.('stop')}
		>
			<SquareIcon class="size-3.5" />
		</button>
	{/if}
</div>
