<!-- Automatic paste checks the destination again after cleanup. -->
<script lang="ts">
	import { Switch } from '@epicenter/ui';
	import { createQuery } from '@tanstack/svelte-query';
	import { mutation, query, runMutation } from 'wellcrafted/query';

	import { type Settings } from '#lib/bindings.gen.ts';
	import { getDictation } from '#lib/dictation-view.ts';
	import { toastOnError } from '#lib/feedback.ts';
	import { app, queryClient } from '#lib/queries.ts';

	import Permission from '../Permission.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import SettingsSection from './SettingsSection.svelte';

	const dictation = getDictation();
	const settings = createQuery(() => query(app.settings.read));
	const pasting = $derived(settings.data?.['output.paste'] === true);
	/** Rust asks macOS whether a paste can land, and says so as a need. */
	const blocked = $derived(
		dictation.needs().some((need) => need.need === 'accessibility'),
	);

	async function save(change: Partial<Settings>) {
		const { error: saveError } = await runMutation(
			queryClient,
			mutation(app.settings.update),
			change,
		);
		toastOnError(saveError, 'Could not save the setting');
	}
</script>

<SettingsSection
	title="When a recording is ready"
	level={3}
	description="Whispering copies your words so you can paste them yourself."
>
	<SettingsRow
		label="Paste at the cursor"
		description="Keep the cursor in the destination app until dictation finishes."
		for="to-cursor"
	>
		<Switch
			id="to-cursor"
			checked={pasting}
			onCheckedChange={(on) => save({ 'output.paste': on })}
		/>
	</SettingsRow>
	{#if pasting && blocked}
		<Permission kind="accessibility" row />
	{/if}
</SettingsSection>

<SettingsSection title="While recording" level={3}>
	<SettingsRow
		label="Pause music and video"
		description="Resumes after recording, and only if something was playing."
		for="pause-media"
	>
		<Switch
			id="pause-media"
			checked={settings.data?.['output.pauseMedia'] === true}
			onCheckedChange={(on) => save({ 'output.pauseMedia': on })}
		/>
	</SettingsRow>
	<SettingsRow
		label="Play start and stop sounds"
		description="A short note as recording starts and as it ends."
		for="sounds"
	>
		<Switch
			id="sounds"
			checked={settings.data?.['output.sounds'] === true}
			onCheckedChange={(on) => save({ 'output.sounds': on })}
		/>
	</SettingsRow>
</SettingsSection>
