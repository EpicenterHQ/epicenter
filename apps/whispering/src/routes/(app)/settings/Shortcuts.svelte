<!-- The microphone owns the lifetime of the cancel shortcut. -->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { DEFAULT_SETTINGS, type Settings } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';
	import ShortcutInput from './ShortcutInput.svelte';

	const dictation = getDictation();
	const settings = createQuery(() => query(app.settings.read));
	const shortcuts = $derived(settings.data ?? DEFAULT_SETTINGS);
	/** Why Rust holds no keys for the shortcut, when it holds none: another app has them, say. */
	const unheld = $derived(
		dictation.needs().find((need) => need.need === 'shortcut')?.reason,
	);

	async function save(change: Partial<Settings>) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			change,
		);
		toastOnError(saveError, 'Could not save the shortcut');
	}
</script>

<SettingsSection description="Select a shortcut to change, reset or clear it.">
	<SettingsRow
		label="Start and stop"
		description={shortcuts['shortcut.toggle']
			? 'Press once to record from any app and again to finish.'
			: 'Start and stop recordings in Whispering.'}
		for="shortcut-toggle"
		error={unheld}
	>
		<ShortcutInput
			id="shortcut-toggle"
			keys={shortcuts['shortcut.toggle']}
			defaultKeys={DEFAULT_SETTINGS['shortcut.toggle']}
			onchange={(keys) => save({ 'shortcut.toggle': keys })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Cancel recording"
		for="shortcut-cancel"
		description={shortcuts['shortcut.cancel']
			? 'Discards the current recording. These keys are reserved only while listening.'
			: 'Shortcut off. Use Cancel in Whispering to discard a recording.'}
	>
		<ShortcutInput
			id="shortcut-cancel"
			keys={shortcuts['shortcut.cancel']}
			defaultKeys={DEFAULT_SETTINGS['shortcut.cancel']}
			onchange={(keys) => save({ 'shortcut.cancel': keys })}
		/>
	</SettingsRow>
</SettingsSection>
