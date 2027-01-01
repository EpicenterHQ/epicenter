<!--
	Settings' Microphone section. Which microphone to record from
	(`MicrophoneSelect`, which Home also shows), and a test of it: the live
	level of the microphone a recording would use, the chosen one or the system
	default while that one is not connected. So a muted or silent one shows
	up here rather than in an empty transcript.

	The test opens the microphone, so it runs only between pressing Test and
	Stop: Settings is one page, and showing it must not hold a microphone
	open. It also ends when a recording starts, which has its own meter,
	when the window is no longer in front, and on leaving Settings. When
	macOS has refused the microphone, the first row says so and offers the
	place to allow it: the system asks only once.
-->
<script lang="ts">
	import {
		commands as recorder,
		type RecordingSignal,
	} from '@epicenter/recorder/native';
	import { Button } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { Channel } from '@tauri-apps/api/core';
	import { query } from 'wellcrafted/query';

	import { HEARD } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { app } from '#lib/queries.ts';

	import LevelMeter from '../../LevelMeter.svelte';
	import MicrophoneSelect from '../MicrophoneSelect.svelte';
	import Permission from '../Permission.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	/** The same query the list reads, for why it could not ask. */
	const connected = createQuery(() => query(app.microphones.list));
	const listError = $derived(connected.error?.message);

	const dictation = getDictation();
	/** Rust reads what macOS decided, without asking, and says a refusal as a need. */
	const refused = $derived(
		dictation.needs().some((need) => need.need === 'microphone'),
	);
	const settings = createQuery(() => query(app.settings.read));
	const microphone = $derived(settings.data?.microphone);
	/**
	 * The microphone a recording would use now: the saved one when connected,
	 * else the system default. A test under way opens again when it changes,
	 * as when the saved one is plugged in or taken away.
	 */
	const inUse = $derived(
		(
			connected.data?.find((input) => input.id === microphone) ??
			connected.data?.find((input) => input.isDefault)
		)?.id,
	);

	/** Whether the person asked to hear the microphone, and has not stopped. */
	let testing = $state(false);
	let level = $state(0);
	let heard = $state(false);
	let meterError = $state<string>();

	const idle = $derived(dictation.microphone().kind === 'idle');

	// A recording ends the test; it does not come back when the recording is over.
	$effect(() => {
		if (!idle) testing = false;
	});

	// Listen to the microphone a recording would use, only while it is being tested.
	$effect(() => {
		if (!testing || !idle) return;
		// Read so the meter follows it; the recorder resolves the preference itself.
		void inUse;
		const device = microphone ?? null;
		level = 0;
		heard = false;
		meterError = undefined;
		let close: (() => void) | undefined;
		let gone = false;
		const levels = new Channel<RecordingSignal>((signal) => {
			if (gone || signal.kind !== 'level') return;
			const next = signal.level ?? 0;
			level = next;
			if (next > HEARD) heard = true;
		});
		void recorder.openMeter(device, levels).then(({ data: id, error }) => {
			if (error !== null) {
				if (gone) return;
				meterError = error.message;
				testing = false;
				return;
			}
			close = () => void recorder.closeMeter(id).catch(() => {});
			if (gone) close();
		});
		return () => {
			gone = true;
			close?.();
		};
	});
</script>

<!-- Behind another app or closed, the window shows no meter to watch. -->
<svelte:window onblur={() => (testing = false)} />

<SettingsSection
	description="Changes apply to your next recording. If the microphone disconnects, Whispering uses the system default."
>
	<SettingsRow label="Record from" for="record-from" error={listError}>
		<div class="w-64 max-w-full"><MicrophoneSelect id="record-from" /></div>
	</SettingsRow>
	{#if refused}
		<Permission kind="microphone" row />
	{/if}
	<SettingsRow
		label="Level"
		description={!idle
			? 'Recording now; the level shows on Home and the pill.'
			: !testing
				? 'Test it to see that this microphone hears you.'
				: heard
					? 'This microphone hears you.'
					: 'Say something: the bars should move.'}
		error={meterError}
	>
		{#if testing}
			<LevelMeter {level} class="text-primary w-24" />
		{/if}
		{#if idle}
			<Button
				variant="outline"
				command={{
					label: testing ? 'Stop' : 'Test',
					run: () => (testing = !testing),
				}}
			/>
		{/if}
	</SettingsRow>
</SettingsSection>
