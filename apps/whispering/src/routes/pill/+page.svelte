<!--
	The floating pill: a take seen from any app, in one line. Its small,
	transparent window never takes focus (`pill.rs`). It hears the
	microphone from Rust; the main window sends whether the pill is on and
	the latest result, and receives the actions triggered by the buttons.

	It shows only while something is happening. Recording: the clock, the
	level, Cancel and Stop. A held key shows "Release" until letting go
	stops the take. The pill then shows saving, transcribing, cleaning up,
	and how the take ended, in the words `showOutcome` gives every screen: a
	few words, and under them the reason when there is one. A clean delivery
	steps aside after a moment, because the text is its own confirmation;
	one that went out another way than asked, or had nothing to transcribe,
	stays long enough to read; a step that failed stays until clicked or the
	next take, so it is not missed. Clicking the pill opens Whispering: at the microphone settings
	while it says No sound, else at the take's recording, where the reason
	is in full with its fix, else at the fix, else at Home.

	`Pill.svelte` draws it; this page decides when it shows and what a
	click does.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { Microphone } from '#lib/platform/bindings.gen.ts';
	import { pill, type PillState } from '#lib/platform/pill.ts';
	import { type Shown, showOutcome } from '#lib/take-result.ts';
	import Pill from '../Pill.svelte';

	/**
	 * How long a result stays before the pill steps aside, by how it reads.
	 * A take under way, and one with no text, stay.
	 */
	const HOLD_MS: Partial<Record<Shown['tone'], number>> = { good: 900, warn: 6000 };

	let pillState = $state.raw<PillState>({ on: false });
	$effect(() => pill.onState((next) => (pillState = next)));
	let microphone = $state.raw<Microphone>({ kind: 'idle' });
	$effect(() => pill.onMicrophone((next) => (microphone = next)));

	const { on, outcome } = $derived(pillState);
	/** Turned off in the settings, the pill is told nothing is happening. */
	const take = $derived<Microphone>(on ? microphone : { kind: 'idle' });

	const shown = $derived(outcome && showOutcome(outcome));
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

	// Starting a take clears how the last one ended, and leaves one still
	// being transcribed showing.
	let wasIdle = true;
	$effect(() => {
		const idle = take.kind === 'idle';
		if (wasIdle && !idle && untrack(() => shown?.tone) !== 'busy') retired = untrack(() => said);
		wasIdle = idle;
	});

	const hidden = $derived(take.kind === 'idle' && (!outcome || retired === said));
	$effect(() => pill.setShown(!hidden));

	const silent = $derived(take.kind === 'listening' && take.silent);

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
		<Pill {take} {shown} onopen={open} onrun={(name) => pill.send({ kind: 'run', name })} />
	{/if}
</main>
