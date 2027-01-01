<!--
	Settings' Shortcuts section. The keys that start and stop recording
	from any app. Escape cancels a recording under way, and has no setting.
	Pressing new keys changes and saves the shortcut. The row shows when
	another app holds it.
-->
<script lang="ts">
	import { Shortcut } from '@epicenter/ui';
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
		description="Discards the current recording. Escape is only reserved while listening."
	>
		<Shortcut label="Esc" />
	</SettingsRow>
</SettingsSection>
