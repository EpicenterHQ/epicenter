<!-- The microphone owns the lifetime of the cancel shortcut. -->
<script lang="ts">
	import { Button } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import type { Settings } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';
	import ShortcutInput from './ShortcutInput.svelte';

	const dictation = getDictation();
	const settings = createQuery(() => query(app.settings.read));
	const cancel = $derived(settings.data?.['shortcut.cancel'] ?? 'Escape');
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

<SettingsSection
	description="These shortcuts work from any app while Whispering is open."
>
	<SettingsRow
		label="Start and stop"
		description="Press once to record and again to finish. Select the shortcut to change it."
		for="shortcut-toggle"
		error={unheld}
	>
		<ShortcutInput
			id="shortcut-toggle"
			keys={settings.data?.['shortcut.toggle'] ?? ''}
			onchange={(keys) => save({ 'shortcut.toggle': keys })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Cancel recording"
		for="shortcut-cancel"
		description={cancel
			? 'Discards the current recording. These keys are reserved only while listening.'
			: 'Shortcut off. Use Cancel in Whispering to discard a recording.'}
	>
		<ShortcutInput
			id="shortcut-cancel"
			keys={cancel}
			onchange={(keys) => save({ 'shortcut.cancel': keys })}
		/>
		{#if cancel}
			<Button
				variant="ghost"
				command={{
					label: 'Turn off',
					run: () => save({ 'shortcut.cancel': '' }),
				}}
			/>
		{/if}
		{#if cancel !== 'Escape'}
			<Button
				variant="ghost"
				command={{
					label: 'Use Escape',
					run: () => save({ 'shortcut.cancel': 'Escape' }),
				}}
			/>
		{/if}
	</SettingsRow>
</SettingsSection>
