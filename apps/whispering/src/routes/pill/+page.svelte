<!--
	The floating pill's own window (`pill.rs`): 224 by 40, transparent, over
	every app. Dictation runs in the main window, which sends what to show;
	presses go back to it, and the actions they ask for run there. The window shows only while the pill does.
-->
<script lang="ts">
	import { pill } from '#lib/platform/index.ts';
	import type { PillState } from '#lib/platform/pill.ts';
	import Pill from '../Pill.svelte';

	let pillState = $state.raw<PillState>({
		take: { kind: 'idle' },
		outcome: { kind: 'none' },
		level: 0,
		silent: false,
		cleaning: false,
	});
	$effect(() => pill.onState((next) => (pillState = next)));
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
	<Pill {pillState} onaction={pill.send} onshownchange={pill.setShown} />
</main>
