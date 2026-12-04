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
	import { AlertGlyph } from '@epicenter/ui/alert';
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CheckIcon from '@lucide/svelte/icons/check';
	import SquareIcon from '@lucide/svelte/icons/square';
	import XIcon from '@lucide/svelte/icons/x';
	import type { Take } from '#lib/dictation-view.ts';
	import type { Shown } from '#lib/take-result.ts';
	import Elapsed from './Elapsed.svelte';
	import LevelMeter from './LevelMeter.svelte';

	let {
		take,
		shown,
		level = 0,
		silent = false,
		onopen,
		onrun,
	}: {
		take: Take;
		/** What became of the latest take, shown while no take is under way. */
		shown?: Shown;
		level?: number;
		/** Whether the take recording now has sent only silence. */
		silent?: boolean;
		/** The pill was clicked. */
		onopen?: () => void;
		/** Cancel or Stop was pressed. */
		onrun?: (name: 'cancel-recording' | 'toggle-recording') => void;
	} = $props();

	const BUTTON =
		'flex size-6 shrink-0 items-center justify-center rounded-full transition duration-150 hover:scale-110 active:scale-95 motion-reduce:transition-none';

	/** The pill is as wide as its words, except while there is a level to show. */
	const wide = $derived(take.kind === 'recording');
	const failed = $derived(take.kind === 'idle' && shown?.tone === 'bad');
</script>

<div
	class={cn(
		// Dark in either theme, so the tokens inside are the dark ones.
		'dark flex h-10 max-w-64 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-medium text-white/90 backdrop-blur-md select-none',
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
		{#if take.kind === 'recording'}
			<Elapsed since={take.startedAt} class="shrink-0 pl-1 tabular-nums" />
			{#if silent}
				<span class="min-w-0 flex-1 truncate text-red-300">No sound</span>
			{:else}
				<LevelMeter {level} class="h-5 flex-1 text-white/80" />
			{/if}
			{#if take.trigger === 'hold'}
				<span class="shrink-0 text-xs text-white/60">Release</span>
			{/if}
		{:else if take.kind !== 'idle'}
			<Spinner class="text-white/70" />
			<span>{take.kind === 'starting' ? 'Starting' : 'Saving'}</span>
		{:else if shown}
			{#if shown.tone === 'busy'}
				<Spinner class="text-white/70" />
			{:else if shown.tone === 'good'}
				<CheckIcon class="size-4 shrink-0 text-green-400" />
			{:else}
				<!-- The "!" is cut out in the pill's own dark, not the window's card. -->
				<AlertGlyph
					kind={shown.tone === 'warn' ? 'warning' : 'error'}
					class={cn('size-4', shown.tone === 'warn' ? 'text-warning' : 'text-destructive')}
					style="--card: #171717"
				/>
			{/if}
			<span class="flex min-w-0 flex-col leading-tight">
				<span class="truncate">{shown.label}</span>
				{#if shown.detail}
					<span class="truncate text-[11px] font-normal text-white/60">{shown.brief ?? shown.detail}</span>
				{/if}
			</span>
		{/if}
	</button>

	{#if take.kind === 'recording' && take.trigger === 'toggle'}
		<button
			type="button"
			class={cn(BUTTON, 'bg-white/10 hover:bg-white/20 hover:text-white')}
			aria-label="Cancel"
			onclick={() => onrun?.('cancel-recording')}
		>
			<XIcon class="size-4" />
		</button>
		<button
			type="button"
			class={cn(BUTTON, 'bg-red-500/60 text-white hover:bg-red-500/80')}
			aria-label="Stop"
			onclick={() => onrun?.('toggle-recording')}
		>
			<SquareIcon class="size-3.5" />
		</button>
	{/if}
</div>
