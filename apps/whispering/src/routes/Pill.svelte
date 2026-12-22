<!--
	The pill as it is drawn, from what it is given: the recording under way, the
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
	import { cn, Spinner } from '@epicenter/ui';
	import SquareIcon from '@lucide/svelte/icons/square';
	import XIcon from '@lucide/svelte/icons/x';

	import { recordingCommands } from '#lib/actions.ts';
	import type {
		LivePreview,
		Microphone,
		WindowPress,
	} from '#lib/bindings.gen.ts';
	import type { Shown } from '#lib/result.ts';

	import Elapsed from './Elapsed.svelte';
	import LevelMeter from './LevelMeter.svelte';
	import ToneIcon from './ToneIcon.svelte';

	let {
		microphone,
		preview,
		shown,
		onopen,
		onpress,
	}: {
		microphone: Microphone;
		preview?: LivePreview | undefined;
		/** What became of the latest recording, shown while the microphone is idle. */
		shown?: Shown;
		/** The pill was clicked. */
		onopen?: () => void;
		/** Cancel or Stop was pressed. Stop never starts recording, so a late click does nothing. */
		onpress?: (press: WindowPress) => void;
	} = $props();

	const recorder = $derived(
		recordingCommands(microphone, (press) => onpress?.(press)),
	);
	const BUTTON =
		'flex size-6 shrink-0 items-center justify-center rounded-full transition duration-150 hover:scale-110 active:scale-95 motion-reduce:transition-none';

	/** The pill is as wide as its words, except while there is a level to show. */
	const live = $derived(
		microphone.kind === 'listening' && preview?.id === microphone.id
			? preview
			: undefined,
	);
	const wide = $derived(microphone.kind === 'listening');
	/** Whether the recording under way has sent only silence. */
	const silent = $derived(microphone.kind === 'listening' && microphone.silent);
	const failed = $derived(microphone.kind === 'idle' && shown?.tone === 'bad');
</script>

<div
	class={cn(
		'flex flex-col items-center select-none',
		live &&
			'w-64 rounded-[20px] bg-neutral-950/95 text-white ring-1 ring-white/15 ring-inset',
	)}
>
	{#if live}
		<div class="flex h-16 w-full flex-col justify-center px-4 pt-2.5">
			<div
				class="flex max-h-[54px] flex-col justify-end overflow-hidden"
				role="group"
				aria-label="Live transcription"
			>
				<p class="shrink-0 text-[14px] leading-[18px] [overflow-wrap:anywhere]">
					{live.committed}<span class="text-white/65">{live.tentative}</span>
				</p>
			</div>
		</div>
	{/if}
	<div
		class={cn(
			// Dark in either theme, so the tokens inside are the dark ones, and the
			// "!" in a mark is cut out in the pill's own dark.
			'dark flex h-10 max-w-64 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-medium text-white/90 backdrop-blur-md select-none [--card:#171717]',
			live
				? 'border-transparent'
				: failed
					? 'border-red-500/50 bg-red-950/90'
					: 'border-white/10 bg-neutral-950/85',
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
			{#if microphone.kind === 'listening'}
				<Elapsed
					since={microphone.startedAt}
					class="shrink-0 pl-1 tabular-nums"
				/>
				{#if silent}
					<span class="min-w-0 flex-1 truncate text-red-300">No sound</span>
				{:else}
					<LevelMeter
						level={microphone.level}
						class="h-5 flex-1 text-white/80"
					/>
				{/if}
			{:else if microphone.kind !== 'idle'}
				<Spinner />
				<span>{microphone.kind === 'opening' ? 'Starting' : 'Saving'}</span>
			{:else if shown}
				<ToneIcon
					tone={shown.tone}
					class={shown.tone === 'busy' ? 'text-white/70' : 'size-4'}
				/>
				<span class="flex min-w-0 flex-col leading-tight">
					<span class="truncate">{shown.label}</span>
					{#if shown.detail}
						<span class="truncate text-[11px] font-normal text-white/60"
							>{shown.detail}</span
						>
					{/if}
				</span>
			{/if}
		</button>

		{#if microphone.kind === 'listening'}
			{#key microphone.id}
				<button
					type="button"
					class={cn(BUTTON, 'bg-white/10 hover:bg-white/20 hover:text-white')}
					aria-label="Cancel"
					onclick={recorder.cancel?.run}
				>
					<XIcon class="size-4" />
				</button>
				<button
					type="button"
					class={cn(BUTTON, 'bg-red-500/60 text-white hover:bg-red-500/80')}
					aria-label="Stop"
					onclick={recorder.stop?.run}
				>
					<SquareIcon class="size-3.5" />
				</button>
			{/key}
		{/if}
	</div>
</div>
