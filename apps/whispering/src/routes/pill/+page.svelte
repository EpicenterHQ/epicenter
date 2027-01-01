<!--
	The floating pill: a recording seen from any app. Its small,
	transparent window never takes focus (`pill.rs`). It hears the
	microphone and each step of a recording from Rust
	(`dictation.svelte.ts`), and presses the microphone itself, so it works
	whatever the main window is doing; the main window sends it nothing.

	It shows only while something is happening. Recording: the clock, the
	level, Cancel and Stop. The pill then shows saving, transcribing,
	cleaning up, and how the recording ended, in the words `showResult` gives
	every screen: a few words, and under them the reason when there is one.
	A recording under way comes first; then a press that made no recording, which
	is why the microphone is idle; then the newest recording's last step. A
	clean delivery steps aside after a moment, because the text is its own
	confirmation; one that went out another way than asked, or had
	nothing to transcribe, stays long enough to read; a step that failed
	stays until clicked or the next press, so it is not missed. Clicking the
	pill opens Whispering: at the Microphone section of Settings while it says No
	sound, else at the recording, where the reason is in full with
	its fix, else at the fix, else at Home.

	`Pill.svelte` draws it; this page decides when it shows and what a
	click does.
-->
<script lang="ts">
	import { commands } from '#lib/bindings.gen.ts';
	import { dictation, watchPill } from '#lib/dictation.svelte.ts';
	import { showFailure, type Shown, showResult } from '#lib/result.ts';
	import { sectionHref } from '#lib/settings-sections.ts';

	import Pill from '../Pill.svelte';

	/**
	 * How long a result stays before the pill steps aside, by how it reads.
	 * A recording under way, and one with no text, stay.
	 */
	const HOLD_MS: Partial<Record<Shown['tone'], number>> = {
		good: 900,
		warn: 6000,
	};

	const pill = watchPill();
	const microphone = $derived(dictation.microphone());
	const result = $derived(pill.result());
	const shown = $derived.by((): Shown | undefined => {
		if (!result) return;
		if (!('note' in result)) return showFailure(result);
		if (result.unsaved) return { tone: 'bad', label: 'Unsaved · Open History' };
		// Leave the full reason in History so the next action fits the pill.
		if ('problem' in result.note && result.note.problem === 'NotCopied')
			return {
				tone: 'bad',
				label: 'Saved to History',
				detail: 'Open History to copy.',
			};
		return showResult(result.note);
	});
	const holdMs = $derived(
		shown?.tone === 'good' && shown.detail
			? 4000
			: shown && HOLD_MS[shown.tone],
	);

	// Each result arrives as a new object, so one that reads as the last did
	// gets its own moment.
	$effect(() => {
		if (!result || holdMs === undefined) return;
		const timer = setTimeout(pill.retire, holdMs);
		return () => clearTimeout(timer);
	});

	const hidden = $derived(microphone.kind === 'idle' && !shown);
	const preview = $derived(pill.preview());
	const expanded = $derived(!!preview);
	$effect(() => void commands.pillShow(!hidden, expanded));

	const silent = $derived(microphone.kind === 'listening' && microphone.silent);

	function open() {
		if (silent) return void commands.mainShow(sectionHref('microphone'));
		void commands.mainShow(
			result && 'note' in result
				? `/recordings?${result.unsaved ? 'recover' : 'id'}=${encodeURIComponent(result.id)}`
				: shown?.fix?.href || '/',
		);
		// The window says the rest, so the pill has said its part.
		if (shown && shown.tone !== 'busy') pill.retire();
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

<main class="flex h-dvh items-end justify-center overflow-hidden">
	{#if !hidden}
		<Pill
			{microphone}
			{preview}
			{shown}
			onopen={open}
			onpress={(press) => void commands.microphonePress(press)}
		/>
	{/if}
</main>
