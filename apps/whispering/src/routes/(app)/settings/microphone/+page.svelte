<!--
	Which microphone to record from (`MicrophoneSelect`, which Home also
	shows). The live level of the microphone a take would use shows under
	the list: the chosen one, or the system default while that one is not
	connected. So a muted or silent one shows up here rather than in an
	empty transcript. The meter closes while a recording runs, which has
	its own. When macOS has refused the microphone, the first row says so
	and offers the place to allow it: the system asks only once.
-->
<script lang="ts">
	import { getDictation } from '#lib/dictation-view.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { commands, HEARD } from '#lib/bindings.gen.ts';
	import { recorder } from '#lib/recorder.ts';
	import { createQuery } from '@tanstack/svelte-query';
	import { microphonesQueries, settingsQueries } from '#lib/queries.ts';
	import LevelMeter from '../../../LevelMeter.svelte';
	import MicrophoneSelect from '../../MicrophoneSelect.svelte';
	import SettingsRow from '../SettingsRow.svelte';
	import SettingsSection from '../SettingsSection.svelte';

	/** The same query the list reads, for why it could not ask. */
	const connected = createQuery(() => microphonesQueries.list());
	const listError = $derived(connected.error?.message);

	const dictation = getDictation();
	/** Rust reads what macOS decided, without asking, and says a refusal as a need. */
	const refused = $derived(dictation.needs().some((need) => need.need === 'microphone'));
	const settings = createQuery(() => settingsQueries.read());
	const microphone = $derived(settings.data?.microphone);
	/**
	 * The microphone a take would use now: the saved one when connected,
	 * else the system default. The meter opens again when it changes, as
	 * when the saved one is plugged in or taken away.
	 */
	const inUse = $derived(
		(connected.data?.find((input) => input.id === microphone) ??
			connected.data?.find((input) => input.isDefault))?.id,
	);

	let level = $state(0);
	let heard = $state(false);
	let meterError = $state<string>();

	const idle = $derived(dictation.take().kind === 'idle');

	// Listen to the microphone a take would use while the page is open and nothing records.
	$effect(() => {
		if (!idle) return;
		// Read so the meter follows it; the recorder resolves the preference itself.
		void inUse;
		const device = microphone ?? null;
		level = 0;
		heard = false;
		meterError = undefined;
		let close: (() => void) | undefined;
		let gone = false;
		void recorder
			.meter(device, (next) => {
				level = next;
				if (next > HEARD) heard = true;
			})
			.then(({ data, error }) => {
				if (gone) return data?.();
				if (error) meterError = error.message;
				else close = data;
			});
		return () => {
			gone = true;
			close?.();
		};
	});
</script>

<svelte:head><title>Microphone · Whispering</title></svelte:head>

<SettingsSection
	title="Microphone"
	description="A choice is used from the next recording on. While it is not connected, the system default is used."
>
	<SettingsRow
		label="Record from"
		for="microphone"
		error={refused ? 'macOS has not allowed Whispering the microphone. Until it does, nothing can be recorded.' : listError}
	>
		{#if refused}
			<Button variant="outline" size="sm" onclick={() => void commands.microphoneAllow()}>Allow in System Settings</Button>
		{/if}
		<div class="w-64 max-w-full"><MicrophoneSelect id="microphone" /></div>
	</SettingsRow>
	<SettingsRow
		label="Level"
		description={!idle
			? 'Recording now; the level shows on Home and the pill.'
			: heard
				? 'This microphone hears you.'
				: 'Say something: the bars should move.'}
		error={meterError}
	>
		{#if idle && !meterError}
			<LevelMeter {level} class="w-24 text-primary" />
		{/if}
	</SettingsRow>
</SettingsSection>
