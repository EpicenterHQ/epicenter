<!--
	The floating pill's own window (`pill.rs`): 224 by 40, transparent, over
	every app. Dictation runs in the main window, which sends what to show;
	presses go back to it, and the actions they ask for run there. The window shows only while the pill does.
-->
<script lang="ts">
	import type { DictationView } from '#lib/dictation-view.ts';
	import { setDictation } from '#lib/dictation-view.ts';
	import { pill } from '#lib/platform/index.ts';
	import { setActions } from '#lib/run.ts';
	import type { PillState } from '#lib/platform/pill/pill.ts';
	import Pill from '../Pill.svelte';

	let state = $state<PillState>({
		take: { kind: 'idle' },
		outcome: { kind: 'none' },
		level: 0,
		silent: false,
		handsFree: { kind: 'off' },
		keys: { toggle: '' },
		cleaning: false,
	});
	$effect(() => pill.onState((next) => (state = next)));

	const view: DictationView = {
		take: () => state.take,
		keys: () => state.keys,
		level: () => state.level,
		silent: () => state.silent,
		handsFree: () => state.handsFree,
		outcome: () => state.outcome,
		needs: () => [],
		isTranscribing: () => false,
		isCleaning: () => state.cleaning,
		dismiss: () => pill.send({ kind: 'dismiss' }),
		show: (href) => pill.send({ kind: 'show', href }),
		transcribe: () => {},
		forget: () => {},
	};
	setDictation(view);
	setActions({ perform: (name, input = {}) => pill.send({ kind: 'run', name, input }), listing: [] });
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
	<Pill onshownchange={(shown) => pill.setShown(shown)} />
</main>
