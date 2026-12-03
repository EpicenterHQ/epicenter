<!--
	The floating pill: a take seen from any app, in one line. Its small,
	transparent window never takes focus (`pill.rs`). The main window
	sends the state to show and receives the actions triggered by the buttons.

	It shows only while something is happening. Recording: the clock, the
	level, Cancel and Stop. A held key shows "Release" until letting go
	stops the take. The pill then shows saving, transcribing, cleaning up,
	and how the take ended, in the words `showResult` gives every screen: a
	few words, and under them the reason when there is one. A clean delivery
	steps aside after a moment, because the text is its own confirmation;
	one that went out another way than asked, or had nothing to transcribe,
	stays long enough to read; a step that failed stays until clicked or the
	next take, so it is not missed. Clicking the pill opens Whispering: at the microphone settings
	while it says No sound, else at the take's recording, where the reason
	is in full with its fix, else at the fix, else at Home.

	It is dark glass in either theme, because it floats over whatever app is
	in front and must read on all of them. Stop is always the rightmost
	button, so the hand learns one place; Cancel sits left of it, grey where
	Stop is red. Both are plain round buttons with no tooltip, which the
	pill's small window could not hold.
-->
<script lang="ts">
	import { Spinner } from '@epicenter/ui/spinner';
	import { cn } from '@epicenter/ui/utils';
	import CheckIcon from '@lucide/svelte/icons/check';
	import SquareIcon from '@lucide/svelte/icons/square';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import XIcon from '@lucide/svelte/icons/x';
	import { pill, type PillState } from '#lib/platform/pill.ts';
	import { type Shown, showResult } from '#lib/take-result.ts';
	import Elapsed from '../Elapsed.svelte';
	import LevelMeter from '../LevelMeter.svelte';

	/**
	 * How long a result stays before the pill steps aside, by how it reads.
	 * A take under way, and one with no text, stay.
	 */
	const HOLD_MS: Partial<Record<Shown['tone'], number>> = { good: 900, warn: 6000 };

	const BUTTON =
		'flex size-6 shrink-0 items-center justify-center rounded-full transition duration-150 hover:scale-110 active:scale-95 motion-reduce:transition-none';

	let pillState = $state.raw<PillState>({
		take: { kind: 'idle' },
		level: 0,
		silent: false,
	});
	$effect(() => pill.onState((next) => (pillState = next)));

	const { take, outcome } = $derived(pillState);

	const shown = $derived(outcome && showResult(outcome));
	/** The outcome as text, to tell one from the next: the state arrives as a new object each time. */
	const said = $derived(JSON.stringify(outcome));
	const holdMs = $derived(shown && HOLD_MS[shown.tone]);

	/** The last outcome whose moment has passed, or that was clicked. */
	let retired = $state<string>();
	$effect(() => {
		const saying = said;
		// A new outcome is unsaid, even one that reads as the last one did.
		retired = undefined;
		if (holdMs === undefined) return;
		const timer = setTimeout(() => (retired = saying), holdMs);
		return () => clearTimeout(timer);
	});

	const hidden = $derived(take.kind === 'idle' && (!outcome || retired === said));
	$effect(() => pill.setShown(!hidden));

	/** The pill is as wide as its words, except while there is a level to show. */
	const wide = $derived(take.kind === 'recording');
	const failed = $derived(take.kind === 'idle' && shown?.tone === 'bad');

	const silent = $derived(take.kind === 'recording' && pillState.silent);

	function open() {
		if (silent) return pill.send({ kind: 'show', href: '/settings/microphone' });
		const ended = take.kind === 'idle' ? outcome : undefined;
		// The window says the rest, so the pill has said its part.
		if (ended && shown?.tone !== 'busy') retired = said;
		pill.send({
			kind: 'show',
			href: ended?.id ? `/recordings?id=${encodeURIComponent(ended.id)}` : (ended && shown?.fix?.href) || '/',
		});
	}
</script>

<svelte:head>
	<title>Whispering pill</title>
	<!-- The window is transparent; only the pill is drawn. -->
	<style>
		html,
		body {
			background: transparent !important;
		}
	</style>
</svelte:head>

<main class="flex h-dvh items-center justify-center">
	{#if !hidden}
		<div
			class={cn(
				'flex h-10 max-w-72 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-medium text-white/90 backdrop-blur-md select-none',
				failed ? 'border-red-500/50 bg-red-950/90' : 'border-white/10 bg-neutral-950/85',
				wide ? 'w-56' : 'w-fit pr-3.5',
			)}
			role="status"
		>
			<button
				type="button"
				class="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left"
				aria-label={silent ? 'Open microphone settings' : 'Open Whispering'}
				onclick={open}
			>
				{#if take.kind === 'recording'}
					<Elapsed since={take.startedAt} class="shrink-0 pl-1 tabular-nums" />
					{#if silent}
						<span class="min-w-0 flex-1 truncate text-red-300">No sound</span>
					{:else}
						<LevelMeter level={pillState.level} class="h-5 flex-1 text-white/80" />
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
						<TriangleAlertIcon
							class={cn(
								'size-4 shrink-0',
								shown.tone === 'bad' ? 'text-red-300' : 'text-amber-300',
							)}
						/>
					{/if}
					<span class="flex min-w-0 flex-col leading-tight">
						<span class="truncate">{shown.label}</span>
						{#if shown.detail}
							<span class="truncate text-[11px] font-normal text-white/60">{shown.detail}</span>
						{/if}
					</span>
				{/if}
			</button>

			{#if take.kind === 'recording' && take.trigger === 'toggle'}
				<button
					type="button"
					class={cn(BUTTON, 'bg-white/10 hover:bg-white/20 hover:text-white')}
					aria-label="Cancel"
					onclick={() => pill.send({ kind: 'run', name: 'cancel-recording' })}
				>
					<XIcon class="size-4" />
				</button>
				<button
					type="button"
					class={cn(BUTTON, 'bg-red-500/60 text-white hover:bg-red-500/80')}
					aria-label="Stop"
					onclick={() => pill.send({ kind: 'run', name: 'toggle-recording' })}
				>
					<SquareIcon class="size-3.5" />
				</button>
			{/if}
		</div>
	{/if}
</main>
