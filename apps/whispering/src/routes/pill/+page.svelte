<!--
	The floating pill: a take seen from any app, in one line. Its small,
	transparent window never takes focus (`pill.rs`). It hears the
	microphone from Rust and reads the newest recording's note itself
	(`dictation.svelte.ts`), and presses the microphone itself, so it works
	whatever the main window is doing; the main window sends it nothing.

	It shows only while something is happening. Recording: the clock, the
	level, Cancel and Stop. The pill then shows saving, transcribing,
	cleaning up, and how the take ended, in the words `showResult` gives
	every screen: a few words, and under them the reason when there is one.
	A take under way comes first; then a press that made no recording, which
	is why the microphone is idle; then what the newest recording's note
	says. A clean delivery steps aside after a moment, because the text is
	its own confirmation; one that went out another way than asked, or had
	nothing to transcribe, stays long enough to read; a step that failed
	stays until clicked or the next take, so it is not missed. Clicking the
	pill opens Whispering: at the microphone settings while it says No
	sound, else at the take's recording, where the reason is in full with
	its fix, else at the fix, else at Home.

	`Pill.svelte` draws it; this page decides when it shows and what a
	click does.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { dictation, watchNewest } from '#lib/dictation.svelte.ts';
	import { commands, type Microphone } from '#lib/bindings.gen.ts';
	import { type Shown, showFailure, showResult } from '#lib/take-result.ts';
	import Pill from '../Pill.svelte';

	/**
	 * How long a result stays before the pill steps aside, by how it reads.
	 * A take under way, and one with no text, stay.
	 */
	const HOLD_MS: Partial<Record<Shown['tone'], number>> = { good: 900, warn: 6000 };

	const recordings = watchNewest();

	/**
	 * The microphone as the pill shows it. A take that ended stays as it was
	 * (Saving) until the change to its note is read, so the pill does not
	 * blink away between the two.
	 */
	let take = $state.raw<Microphone>(dictation.take());
	$effect(() => {
		const now = dictation.take();
		if (now.kind !== 'idle' || !recordings.reading()) take = now;
	});

	const failure = $derived(take.kind === 'idle' ? take.failure : undefined);
	const newest = $derived(failure ? undefined : recordings.newest());
	const shown = $derived(
		failure ? showFailure(failure) : newest?.note ? showResult(newest.note) : undefined,
	);
	/** What is shown as text, to tell one result from the next. An edit to a recording's text is not one. */
	const said = $derived(JSON.stringify(failure ?? [newest?.id, newest?.note]));
	const holdMs = $derived(shown && HOLD_MS[shown.tone]);

	/** The last result whose moment has passed, or that was clicked. */
	let retired = $state<string>();
	$effect(() => {
		const saying = said;
		// A new result is unsaid, even one that reads as the last one did.
		retired = undefined;
		if (holdMs === undefined) return;
		const timer = setTimeout(() => (retired = saying), holdMs);
		return () => clearTimeout(timer);
	});
	// A new take clears how the last one ended. A recording the worker still
	// has says something new when it is done, and shows again then.
	const taking = $derived(take.kind !== 'idle');
	$effect(() => {
		if (taking) retired = untrack(() => said);
	});

	const hidden = $derived(!taking && (!shown || retired === said));
	$effect(() => void commands.pillShow(!hidden));

	const silent = $derived(take.kind === 'listening' && take.silent);

	function open() {
		if (silent) return void commands.mainShow('/settings/microphone');
		const ended = taking ? undefined : shown;
		// The window says the rest, so the pill has said its part.
		if (ended && ended.tone !== 'busy') retired = said;
		void commands.mainShow(
			ended && newest ? `/recordings?id=${encodeURIComponent(newest.id)}` : ended?.fix?.href || '/',
		);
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
		<Pill {take} {shown} onopen={open} onpress={(press) => void commands.microphonePress(press)} />
	{/if}
</main>
